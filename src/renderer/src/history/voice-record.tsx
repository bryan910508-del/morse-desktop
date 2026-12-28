import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { BellOff, Lock, Pause, Play, Save, Send, Square, Trash2, X } from 'lucide-react'
import type { LocalOutgoing } from '../../../shared/delivery'
import type { ReplyBinding, ReplyDraftSnapshot } from '../../../shared/reply-draft'
import { maxVoiceCaptureBytes, voiceCaptureMime, type VoiceCapturePreview, type VoiceCaptureTarget } from '../../../shared/voice-capture'
import { startVoiceRecorder, unheardContext, voiceAudioConstraints } from './voice-capture-format'
import type { VoiceDraftRecord, VoiceDraftWrite } from '../../../shared/voice-draft'
import type { VoiceQueueView } from '../../../shared/voice-queue-preview'
import type { VoiceSendRequest } from '../../../shared/voice-send'
import { controller } from '../app/ui'
import { errorText } from '../app/format'
import { trackWrite } from '../app/drafts'
import { Spinner } from '../ui/controls'
import { confirmBox } from '../ui/layers'
import { longestVoice, recordTips, takeHold, useLeaveQuestion, useRecordEscape, type HeldRef } from './record-button'
import { useRecordingHere } from './recording-now'
import { tr } from '../../../shared/i18n'
import { captureMessage } from '../app/capture-message'
import { popupMenu, pointFor } from '../ui/popup-menu'
import type { DeferredWhen } from '../../../shared/deferred-send'
import { attachmentSendRows, queuedToast } from './deferred-send'
import { canSendSilently } from '../../../shared/silent-send'
import { canTrimVoice, decodedPeaks, minTrimSeconds, moveTrimHandle, trimmedWhole, type TrimRange } from './voice-trim'

// Review 11:4x S2: the voice's send button offers «무음 전송», as tdesktop's send button does while a voice is listened to
// (history_view_compose_controls.cpp:4128-4168 → :3024 requestToSendWithOptions). A retry keeps the first press's request:
// it is the same message (its id) and goes as it was first queued, so the menu is not offered while one is waiting
// (self-review silent F1: it was shown and changed nothing).
// Contract attach-schedule: and the field's «예약 전송» · «온라인시 보내기» — a voice is one message (1 단계).
function sendMenu(event: React.MouseEvent<HTMLElement>, accountUid: string, chatId: string, run: (silent: boolean, later?: DeferredWhen) => void): void {
  const rows = attachmentSendRows(accountUid, chatId, true, run)
  if (rows.some(Boolean)) popupMenu.open(pointFor(event, event.currentTarget), rows)
}

function mediaDuration(url: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const audio = new Audio()
    const timer = setTimeout(() => { cleanup(); reject(new Error(tr('녹음 길이를 확인하지 못했습니다.'))) }, 10000)
    const cleanup = (): void => { clearTimeout(timer); audio.removeAttribute('src'); audio.load() }
    audio.preload = 'metadata'
    audio.onloadedmetadata = () => { const value = audio.duration; cleanup(); Number.isFinite(value) ? resolve(value) : reject(new Error(tr('녹음 길이를 확인하지 못했습니다.'))) }
    audio.onerror = () => { cleanup(); reject(new Error(tr('녹음한 음성을 읽지 못했습니다.'))) }
    audio.src = url
  })
}

const clock = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`

function replyBinding(reply: ReplyDraftSnapshot): ReplyBinding | null {
  if (reply.status !== 'none' && reply.status !== 'ready') throw new Error(tr('답장할 메시지를 불러오는 중이에요. 잠시 후 보내거나 답장을 취소해 주세요.'))
  return reply.selection
}

// Plays a local preview URL; pauses when the window loses focus or is hidden.
// #532: with a range, only the range plays (tdesktop ListenWrap plays the selected trim range), and the progress is the
// range's.
export function usePreviewAudio(url: string | null, range?: TrimRange | null) {
  const element = useRef<HTMLAudioElement | null>(null), autoplay = useRef(false), rangeRef = useRef(range)
  rangeRef.current = range
  const [playing, setPlaying] = useState(false), [progress, setProgress] = useState(0)
  useEffect(() => {
    if (!url) return
    const audio = new Audio(url)
    audio.preload = 'auto'
    let frame = 0
    const report = (): void => {
      const span = rangeRef.current
      if (!span) { setProgress(audio.duration ? audio.currentTime / audio.duration : 0); return }
      if (audio.currentTime >= span.to) { audio.pause(); audio.currentTime = span.from; setProgress(0); return }
      setProgress(Math.max(0, (audio.currentTime - span.from) / (span.to - span.from)))
    }
    // The range's end is watched every frame while it plays, not only at the element's quarter-second updates.
    const watch = (): void => { report(); if (!audio.paused) frame = requestAnimationFrame(watch) }
    audio.ontimeupdate = report
    audio.onplaying = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(watch) }
    audio.onplay = () => setPlaying(true)
    audio.onpause = () => setPlaying(false)
    audio.onended = () => { setPlaying(false); setProgress(0) }
    element.current = audio
    const pause = (): void => audio.pause()
    const hidden = (): void => { if (document.hidden) audio.pause() }
    window.addEventListener('blur', pause); document.addEventListener('visibilitychange', hidden)
    if (autoplay.current) { autoplay.current = false; void audio.play().catch(() => {}) }
    return () => {
      window.removeEventListener('blur', pause); document.removeEventListener('visibilitychange', hidden)
      cancelAnimationFrame(frame); audio.onpause = null; audio.pause(); audio.removeAttribute('src'); audio.load()
      element.current = null; setPlaying(false); setProgress(0)
    }
  }, [url])
  return {
    playing, progress,
    toggle(): void {
      const audio = element.current, span = rangeRef.current
      if (!audio) { autoplay.current = true; return }
      if (!audio.paused) { audio.pause(); return }
      // #869: asked for while a lock held it, or before its room was back, it was refused, and a refused sound stays so till it is asked for again.
      if (audio.error) audio.load()
      if (span && (audio.currentTime < span.from || audio.currentTime >= span.to - .02)) audio.currentTime = span.from
      void audio.play().catch(() => {})
    },
    // A handle moved: a paused preview starts again from the range's start.
    restart(): void { const audio = element.current, span = rangeRef.current; if (!audio || !span) return; audio.pause(); audio.currentTime = span.from; setProgress(0) },
    pause(): void { autoplay.current = false; element.current?.pause() }
  }
}

const waveBars = 48
// #532: the stopped recording's waveform (tdesktop ListenWrap), with a handle at each end from two seconds (canTrim): what is
// outside them is dimmed and is cut off when the voice is sent or kept. A handle is dragged, or moved by the arrow keys (a
// tenth of a second, a second with Shift), never closer than a second to the other.
function VoiceTrimWave({ peaks, duration, range, progress, disabled, onRange }: { peaks: number[] | null; duration: number; range: TrimRange; progress: number; disabled: boolean; onRange(range: TrimRange): void }) {
  const box = useRef<HTMLSpanElement | null>(null)
  const trimmable = canTrimVoice(duration)
  const share = (seconds: number): number => duration > 0 ? seconds / duration : 0
  const played = share(range.from + progress * (range.to - range.from))
  const drag = (side: 'from' | 'to') => (event: ReactPointerEvent<HTMLButtonElement>): void => {
    if (disabled) return
    event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId)
    const handle = event.currentTarget, rect = box.current!.getBoundingClientRect()
    const move = (next: PointerEvent): void => { onRange(moveTrimHandle(rangeNow.current, side, Math.max(0, Math.min(1, (next.clientX - rect.left) / rect.width)) * duration, duration)) }
    const end = (): void => { handle.removeEventListener('pointermove', move); handle.removeEventListener('pointerup', end); handle.removeEventListener('pointercancel', end) }
    handle.addEventListener('pointermove', move); handle.addEventListener('pointerup', end); handle.addEventListener('pointercancel', end)
  }
  const rangeNow = useRef(range); rangeNow.current = range
  const keys = (side: 'from' | 'to') => (event: ReactKeyboardEvent<HTMLButtonElement>): void => {
    const step = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0
    if (!step || disabled) return
    event.preventDefault(); event.stopPropagation()
    onRange(moveTrimHandle(range, side, range[side] + step * (event.shiftKey ? 1 : .1), duration))
  }
  const bars = peaks ?? Array<number>(waveBars).fill(.12)
  return <span ref={box} className={`voice-trim-wave${trimmable ? ' trimmable' : ''}`}>
    <span className="voice-trim-bars" aria-hidden="true">{bars.map((peak, index) => {
      const at = (index + .5) / bars.length, inside = at >= share(range.from) && at <= share(range.to)
      return <i key={index} className={!inside ? 'out' : at <= played ? 'played' : undefined} style={{ height: `${Math.round(3 + peak * 21)}px` }} />
    })}</span>
    {trimmable && <>
      <span className="voice-trim-frame" style={{ left: `${share(range.from) * 100}%`, width: `${share(range.to - range.from) * 100}%` }} aria-hidden="true" />
      {(['from', 'to'] as const).map(side => <button key={side} type="button" className={`voice-trim-handle ${side}`} role="slider" disabled={disabled}
        aria-label={side === 'from' ? tr('보낼 시작') : tr('보낼 끝')} aria-valuemin={0} aria-valuemax={Math.round(duration * 10) / 10}
        aria-valuenow={Math.round(range[side] * 10) / 10} aria-valuetext={clock(range[side])} title={tr('끌어서 앞뒤를 자릅니다 (최소 {0}초)', [String(minTrimSeconds)])}
        style={{ left: `${share(range[side]) * 100}%` }} onPointerDown={drag(side)} onKeyDown={keys(side)} />)}
    </>}
  </span>
}

// HistoryView::Controls::VoiceRecordBar: record, then send at once or stop to
// listen (ListenWrap), where the recording can be deleted, kept or sent.
// P2 gaps-41 ②: how long before its grant ends a preview is kept the «보관» way.
const keepBeforeMs = 15_000
export function VoiceRecordBar({ accountUid, chatId, reply, held, onSaved, onClose }: { accountUid: string; chatId: string; reply(): ReplyDraftSnapshot; held?: HeldRef; onSaved(record: VoiceDraftRecord): void; onClose(): void }) {
  // Held from the record button: releasing sends or cancels until the recording is locked by dragging up.
  const [locked, setLocked] = useState(!held)
  const [elapsed, setElapsed] = useState(0), [level, setLevel] = useState(0)
  const [phase, setPhase] = useState<'starting' | 'recording' | 'finishing' | 'preview'>('starting')
  useRecordingHere(phase === 'starting' || phase === 'recording')
  const [preview, setPreview] = useState<{ capture: VoiceCapturePreview; duration: number } | null>(null)
  const [busy, setBusy] = useState<'send' | 'save' | null>(null)
  // #532: the range to keep, between the waveform's handles, and the waveform read from the recording.
  const [range, setRange] = useState<TrimRange | null>(null), [peaks, setPeaks] = useState<number[] | null>(null)
  const rangeRef = useRef(range); rangeRef.current = range
  const target = useRef<VoiceCaptureTarget>({ id: crypto.randomUUID(), chatId })
  const recorder = useRef<MediaRecorder | null>(null), stream = useRef<MediaStream | null>(null), chunks = useRef<Blob[]>([]), size = useRef(0)
  const started = useRef(0), finished = useRef(false), stopping = useRef(false), sending = useRef(false), alive = useRef(true)
  const sendAttempt = useRef<VoiceSendRequest | null>(null), saveAttempt = useRef<VoiceDraftWrite | null>(null), laterAttempt = useRef<DeferredWhen | undefined>(undefined)
  const ticking = useRef<ReturnType<typeof setInterval> | null>(null)
  const phaseRef = useRef(phase); phaseRef.current = phase
  const closeRef = useRef(onClose); closeRef.current = onClose
  // #854: a lock came upon it: it is on its way to the chat's kept voice, and nothing here throws it away any more.
  const keeping = useRef(false)
  const player = usePreviewAudio(preview?.capture.url ?? null, range)

  const stopTracks = (): void => { stream.current?.getTracks().forEach(track => track.stop()); stream.current = null }
  const release = (): void => { void window.morse.releaseVoiceCapture(target.current.id).catch(() => {}) }
  const cancel = (message?: string): void => {
    if (finished.current || sending.current || keeping.current) return
    finished.current = true
    const current = recorder.current; recorder.current = null
    if (current) { current.ondataavailable = null; current.onstop = null; if (current.state !== 'inactive') current.stop() }
    stopTracks(); chunks.current = []
    release()
    if (message) controller.toast(message, 'error')
    else if (sendAttempt.current) controller.toast(tr('녹음을 닫았습니다. 이미 보내졌다면 전송은 취소되지 않습니다.'))
    if (alive.current) closeRef.current()
  }
  // #532 (tdesktop applyTrimBeforeSend): before the recording is sent or kept, the range between the handles is cut from it in
  // the main process; the cut takes the preview's place, so a send tried again sends that same cut.
  async function cut(capture: VoiceCapturePreview, duration: number): Promise<{ capture: VoiceCapturePreview; duration: number } | null> {
    const span = rangeRef.current
    if (!span || !canTrimVoice(duration) || trimmedWhole(span, duration)) return { capture, duration }
    try {
      const result = await window.morse.trimVoiceCapture(accountUid, target.current, capture.sha256, span.from, span.to)
      rangeRef.current = { from: 0, to: result.duration }
      if (alive.current) { setPreview(result); setRange({ from: 0, to: result.duration }) }
      return result
    } catch (reason) { if (!keeping.current) controller.toast(errorText(reason, tr('음성을 자르지 못했습니다.')), 'error'); return null }
  }
  // 2-04 (33) → 2-18: a «later» send (attach-schedule) is cut the same way first — what is queued is what was heard.
  async function send(capture: VoiceCapturePreview, duration: number, silent = false, later?: DeferredWhen): Promise<void> {
    if (sending.current || finished.current) return
    let request = sendAttempt.current
    if (!request) {
      laterAttempt.current = later
      sending.current = true; setBusy('send'); player.pause()
      const kept = await cut(capture, duration); if (!kept) { sending.current = false; laterAttempt.current = undefined; if (keeping.current) void keep(null, duration); else if (alive.current) setBusy(null); return }
      sending.current = false; capture = kept.capture; duration = kept.duration
      try { request = { id: target.current.id, chatId, duration: Math.min(60, duration), sha256: capture.sha256, reply: replyBinding(reply()), ...(silent ? { silent: true as const } : {}) } }
      catch (reason) { controller.toast(errorText(reason, tr('답장할 메시지를 불러오는 중이에요. 잠시 후 보내거나 답장을 취소해 주세요.')), 'error'); if (alive.current) setBusy(null); setPreview({ capture, duration }); setPhase('preview'); return }
    }
    sendAttempt.current = request; sending.current = true
    setBusy('send'); player.pause()
    try {
      const answer = await trackWrite(window.morse.sendVoiceCapture(accountUid, request, laterAttempt.current))
      // Review 12-01 02:1x ① (R2): pressed again after an error, the earlier send under this id already stands.
      if (answer === 'already') controller.toast(tr('이미 보낸 음성 메시지입니다. 처음 고른 방식대로 보냅니다.'))
      else if (laterAttempt.current) queuedToast(laterAttempt.current)
      finished.current = true
      if (alive.current) closeRef.current()
    } catch (reason) {
      // 2-18 release review R2: a «later» send refused before anything was queued (queuedSend) leaves the way to send open —
      // the same message id goes again whichever way is chosen (the queue knows it).
      if (laterAttempt.current) { sendAttempt.current = null; laterAttempt.current = undefined }
      if (alive.current) { setPreview({ capture, duration }); setPhase('preview') }
      if (!keeping.current) controller.toast(tr('{0} 다시 보내면 같은 메시지로 확인합니다.', [errorText(reason, tr('음성 메시지를 보내지 못했습니다.'))]), 'error')
    } finally {
      sending.current = false
      if (keeping.current && !finished.current) void keep(null, duration)
      else if (alive.current) setBusy(null)
      else if (!finished.current) { finished.current = true; release() }
    }
  }
  async function deliver(mode: 'send' | 'review'): Promise<void> {
    const parts = chunks.current; chunks.current = []
    const data = new Uint8Array(await new Blob(parts, { type: voiceCaptureMime }).arrayBuffer())
    let capture: VoiceCapturePreview, duration: number
    try {
      if (keeping.current) return
      capture = await window.morse.finishVoiceCapture(accountUid, target.current, data)
      duration = await mediaDuration(capture.url)
      if (duration < .5) throw new Error(tr('0.5초보다 짧은 음성은 보낼 수 없습니다.'))
    } catch (reason) { sending.current = false; cancel(errorText(reason, tr('녹음을 준비하지 못했습니다.'))); return }
    finally { if (keeping.current) { sending.current = false; void keep(data, recorded.current) } else data.fill(0) }
    if (keeping.current) return
    sending.current = false
    if (!alive.current && mode !== 'send') { cancel(); return }
    if (mode === 'send') { await send(capture, duration); return }
    setRange({ from: 0, to: duration }); setPreview({ capture, duration }); setPhase('preview')
  }
  // #854 (tdesktop has no such lock; the person's own words are kept, review 12-24): the «보관» way, by the main process, which may still write under a lock.
  // `data`: stopped by the lock itself, not handed over yet.
  const recorded = useRef(0)
  async function keep(data: Uint8Array | null, duration: number): Promise<void> {
    const span = data ? null : rangeRef.current
    if (alive.current) setBusy('save')
    player.pause()
    try {
      const record = await trackWrite(window.morse.keepVoiceCapture(accountUid, target.current, { duration: Math.min(60, duration), ...(span && canTrimVoice(duration) && !trimmedWhole(span, duration) ? { from: span.from, to: span.to } : {}) }, data ?? undefined))
      finished.current = true
      if (alive.current) { onSaved(record); closeRef.current() }
    } catch { keeping.current = false; cancel(tr('녹음을 더 이상 사용할 수 없어 닫았습니다.')) }
    finally { data?.fill(0) }
  }
  const lock = (): void => {
    if (finished.current || keeping.current) return
    if (!recorder.current) { cancel(tr('녹음을 더 이상 사용할 수 없어 닫았습니다.')); return }
    keeping.current = true
    // What is being finished, sent or kept takes this way at its own end, unless it gets there.
    if (!stopping.current) stop('review')
    else if (phase === 'preview' && preview && !busy && !sending.current) void keep(null, preview.duration)
  }
  const lockRef = useRef(lock); lockRef.current = lock
  const stop = (mode: 'send' | 'review'): void => {
    const current = recorder.current
    if (!current || stopping.current || finished.current) return
    stopping.current = true
    // The clock stops where the recording does, while it is finished and sent.
    if (ticking.current) { clearInterval(ticking.current); ticking.current = null }
    recorded.current = Math.min(60, (performance.now() - started.current) / 1000)
    setElapsed(recorded.current)
    // A send keeps running when the bar closes; a review is released instead.
    sending.current = mode === 'send'
    setPhase('finishing')
    current.onstop = () => { stopTracks(); void deliver(mode) }
    if (current.state === 'recording') current.stop()
  }
  async function save(): Promise<void> {
    if (!preview || busy || sending.current || sendAttempt.current) return
    setBusy('save'); player.pause()
    try {
      if (!saveAttempt.current) {
        const kept = await cut(preview.capture, preview.duration); if (!kept) return
        const current = await window.morse.readVoiceDraft(accountUid, chatId)
        saveAttempt.current = { chatId, expected: current.revision, revision: crypto.randomUUID(), voice: { id: target.current.id, bytes: kept.capture.bytes, sha256: kept.capture.sha256, duration: Math.min(60, kept.duration) } }
      }
      const request = saveAttempt.current
      const record = await trackWrite(window.morse.writeVoiceDraft(accountUid, request))
      if (record.revision !== request.revision) throw new Error(tr('음성 보관 결과를 확인하지 못했습니다.'))
      saveAttempt.current = null; keeping.current = false
      onSaved(record)
      controller.toast(tr('음성을 보관했습니다. 이 대화에서 나중에 보낼 수 있습니다.'))
      cancel()
    } catch (reason) { if (!keeping.current) controller.toast(errorText(reason, tr('음성을 보관하지 못했습니다.')), 'error') }
    finally { if (keeping.current && !finished.current) void keep(null, preview.duration); else if (alive.current) setBusy(null) }
  }
  useLeaveQuestion((locked && phase === 'recording') || (phase === 'preview' && !busy), tr('녹음한 음성 메시지를 버릴까요?'))
  useRecordEscape(phase === 'preview', Boolean(busy), tr('녹음한 음성 메시지를 버릴까요?'), () => cancel())
  const heldActions = useRef({ stop, cancel }); heldActions.current = { stop, cancel }
  useEffect(() => {
    if (!held) return
    return takeHold(held, {
      release: send => {
        const { stop: finish, cancel: drop } = heldActions.current
        // Let go after it had stopped at its longest length: it waits to be listened to.
        if (stopping.current) return
        if (!send) { drop(); return }
        // Too short to be a message, as Telegram drops one under its minimum and shows the hold tip.
        if (phaseRef.current !== 'recording' || performance.now() - started.current < 500) { drop(); controller.toast(recordTips.hold); return }
        finish('send')
      },
      lock: () => setLocked(true)
    })
  }, [held])

  useEffect(() => {
    alive.current = true
    let meter: { context: AudioContext; interval: ReturnType<typeof setInterval> } | null = null, timer: ReturnType<typeof setTimeout> | null = null
    // #754: leaving, covering or hiding the window ends nothing here; the app's lock, the computer's and its sleep stop it (main process,
    // updateScreenProtection), and what was said is kept (#854).
    const unsubscribe = window.morse.onEvent(event => {
      if (event.type === 'voice-capture-locked' && event.id === target.current.id) { lockRef.current(); return }
      if (event.type !== 'voice-capture-revoked' || event.id !== target.current.id || sending.current || finished.current) return
      // The microphone goes off here: a bar told only to close found its recording «finished», and let nothing go.
      cancel(tr('녹음을 더 이상 사용할 수 없어 닫았습니다.'))
    })
    void (async () => {
      try {
        const report = (step: string, reason?: unknown, detail?: string): void => { window.morse.recordVoiceStep({ surface: 'chat', step, ...(reason instanceof Error ? { name: reason.name } : {}), ...(detail ? { detail } : {}) }) }
        if (typeof MediaRecorder === 'undefined' || !MediaRecorder.isTypeSupported(voiceCaptureMime)) { report('recorder-unsupported'); throw new Error(tr('이 환경에서는 Morse 음성 형식(AAC)으로 녹음할 수 없습니다.')) }
        try { await window.morse.beginVoiceCapture(accountUid, target.current) } catch (reason) { report('begin-failed', reason); throw reason }
        if (finished.current) return
        let input: MediaStream
        // Review 11-30 19:3x ①: the raw input, as tdesktop records it (voice-capture-format.ts).
        try { input = await navigator.mediaDevices.getUserMedia({ audio: voiceAudioConstraints, video: false }) }
        catch (reason) { report('mic-open-failed', reason); throw reason }
        if (finished.current) { input.getTracks().forEach(track => track.stop()); return }
        stream.current = input
        if (input.getAudioTracks().length !== 1) throw new Error(tr('하나의 마이크 입력을 확인해 주세요.'))
        try { await window.morse.activateVoiceCapture(accountUid, target.current) } catch (reason) { report('activate-failed', reason); throw reason }
        if (finished.current) return
        input.getAudioTracks()[0]!.addEventListener('ended', () => { if (phaseRef.current === 'recording') cancel(tr('마이크 입력이 중단되었습니다.')) }, { once: true })
        started.current = performance.now()
        // Review 11-30 19:3x ①: 64 kbps, or the encoder's own choice where it refuses that at start (voice-capture-format.ts).
        startVoiceRecorder(input, voiceCaptureMime, {
          use: next => { recorder.current = next },
          data: event => {
            if (!event.data.size) return
            size.current += event.data.size
            if (size.current >= maxVoiceCaptureBytes || chunks.current.length >= 256) { cancel(tr('녹음 크기 한도를 넘었습니다.')); return }
            chunks.current.push(event.data)
          },
          error: () => { report('recorder-error'); cancel(tr('마이크 녹음 중 오류가 발생했습니다.')) },
          step: (step, detail) => report(step, undefined, detail)
        })
        setPhase('recording'); report('recording-started')
        // #754 · #857 (the user, 12-24): at its longest length a recording stops, to be listened to and sent by hand — its button still held or not, its window in
        // front or left (tdesktop history_view_voice_record_bar.cpp:2652-2658, StopType::Listen): nothing goes by itself.
        timer = setTimeout(() => { if (stopping.current) return; stop('review'); controller.toast(longestVoice()) }, 60000)
        const context = unheardContext(), analyser = context.createAnalyser(), samples = new Float32Array(1024)
        analyser.fftSize = samples.length
        context.createMediaStreamSource(input).connect(analyser)
        meter = { context, interval: setInterval(() => {
          setElapsed((performance.now() - started.current) / 1000)
          analyser.getFloatTimeDomainData(samples)
          let sum = 0; for (const sample of samples) sum += sample * sample
          const db = 20 * Math.log10(Math.sqrt(sum / samples.length) || 1e-6)
          setLevel(Math.max(0, Math.min(1, (db + 50) / 50)))
        }, 100) }
        ticking.current = meter.interval
      } catch (reason) { cancel(captureMessage(reason, 'audio', tr('녹음을 시작하지 못했습니다.'))) }
    })()
    return () => {
      alive.current = false
      unsubscribe()
      if (timer) clearTimeout(timer)
      if (meter) { clearInterval(meter.interval); void meter.context.close().catch(() => {}) }
      cancel()
    }
  }, [])
  useEffect(() => { if (phase === 'finishing' || phase === 'preview') setLevel(0) }, [phase])
  // #532: the waveform of what is previewed, read again after a cut.
  useEffect(() => {
    setPeaks(null)
    const url = preview?.capture.url
    if (!url) return
    const abort = new AbortController()
    void decodedPeaks(url, waveBars, abort.signal).then(next => { if (!abort.signal.aborted) setPeaks(next) }, () => {})
    return () => abort.abort()
  }, [preview?.capture.url])
  // P2 gaps-41 ② (review 01:0x): nothing goes unseen — the capture's grant still ends with its preview (voice-captures.ts), but shortly
  // before, the recording goes the «보관» way the save button takes, so it stays in the chat's kept voice; the close at the end is the
  // last resort (a save refused or under way elsewhere).
  const saveRef = useRef(save); saveRef.current = save
  useEffect(() => {
    if (!preview) return
    const keep = setTimeout(() => { void saveRef.current() }, Math.max(0, preview.capture.expiresAt - Date.now() - keepBeforeMs))
    const timer = setTimeout(() => cancel(tr('미리 듣기 시간이 지나 녹음을 닫았습니다.')), Math.max(0, preview.capture.expiresAt - Date.now()))
    return () => { clearTimeout(keep); clearTimeout(timer) }
  }, [preview])

  if (phase === 'preview' && preview) return <div className="voice-record-bar preview" role="group" aria-label={tr('녹음 미리 듣기')}>
    <button className="icon-button" aria-label={tr('녹음 삭제')} disabled={Boolean(busy)} onClick={() => cancel()}><Trash2 size={20} /></button>
    <button type="button" className="voice-preview-play" aria-label={player.playing ? tr('일시 정지') : tr('미리 듣기')} onClick={player.toggle}>{player.playing ? <Pause size={18} /> : <Play size={18} />}</button>
    <VoiceTrimWave peaks={peaks} duration={preview.duration} range={range ?? { from: 0, to: preview.duration }} progress={player.progress} disabled={Boolean(busy)}
      onRange={next => { setRange(next); if (!player.playing) player.restart() }} />
    <span className="voice-record-time">{clock(range && canTrimVoice(preview.duration) ? range.to - range.from : preview.duration)}</span>
    <button className="icon-button" aria-label={tr('보내지 않고 보관')} title={tr('보내지 않고 보관')} disabled={Boolean(busy) || Boolean(sendAttempt.current)} onClick={() => { void save() }}>{busy === 'save' ? <Spinner size={18} /> : <Save size={20} />}</button>
    <button className="compose-send" aria-label={tr('음성 메시지 보내기')} disabled={Boolean(busy)} onClick={() => { void send(preview.capture, preview.duration) }}
      onContextMenu={event => { event.preventDefault(); if (!sendAttempt.current) sendMenu(event, accountUid, chatId, (quiet, later) => { void send(preview.capture, preview.duration, quiet, later) }) }}>{busy === 'send' ? <Spinner size={18} /> : <Send size={20} />}</button>
  </div>
  const seconds = Math.min(60, elapsed)
  // P2 gaps-41 V3 (history_view_voice_record_bar.cpp:139-145 QLocale().decimalPoint()): the tenths after the locale's decimal point.
  const decimalPoint = new Intl.NumberFormat().formatToParts(1.5).find(part => part.type === 'decimal')?.value ?? '.'
  if (!locked) return <div className="voice-record-bar held" role="status" aria-label={tr('음성 녹음')}>
    <span className="voice-record-dot" style={{ transform: `scale(${1 + level * .6})` }} />
    <span className="voice-record-time">{Math.floor(seconds / 60)}:{String(Math.floor(seconds % 60)).padStart(2, '0')}{decimalPoint}{Math.floor((seconds % 1) * 10)}</span>
    <span className="voice-record-hint">{phase === 'starting' ? tr('마이크를 준비하고 있습니다…') : recordTips.held}</span>
    <span className="voice-record-lock" aria-hidden="true"><Lock size={18} /></span>
  </div>
  return <div className="voice-record-bar" role="status" aria-label={tr('음성 녹음')}>
    <span className="voice-record-dot" style={{ transform: `scale(${1 + level * .6})` }} />
    <span className="voice-record-time">{Math.floor(seconds / 60)}:{String(Math.floor(seconds % 60)).padStart(2, '0')}{decimalPoint}{Math.floor((seconds % 1) * 10)}</span>
    <span className="voice-record-hint">{phase === 'starting' ? tr('마이크를 준비하고 있습니다…') : phase === 'finishing' ? tr('녹음을 마무리하는 중…') : tr('Esc를 누르면 취소됩니다')}</span>
    <button className="icon-button" aria-label={tr('녹음 취소')} disabled={phase === 'finishing'} onClick={() => cancel()}><X size={22} /></button>
    <button className="icon-button" aria-label={tr('멈추고 들어보기')} title={tr('멈추고 들어보기')} disabled={phase !== 'recording'} onClick={() => stop('review')}><Square size={20} /></button>
    <button className="compose-send" aria-label={tr('음성 메시지 보내기')} disabled={phase !== 'recording'} onClick={() => stop('send')}><Send size={20} /></button>
  </div>
}

// Morse voice draft: a recording kept on this device for the chat. It must be
// reopened (restored) before it can be played or sent.
export function VoiceDraftBar({ accountUid, chatId, record, reply, onChange }: { accountUid: string; chatId: string; record: VoiceDraftRecord; reply(): ReplyDraftSnapshot; onChange(record: VoiceDraftRecord): void }) {
  const voice = record.voice!, revision = record.revision!
  const [opened, setOpened] = useState<{ url: string; expiresAt: number } | null>(null)
  const [busy, setBusy] = useState<'open' | 'send' | 'delete' | null>(null)
  const restored = useRef(false), alive = useRef(true)
  const sendAttempt = useRef<VoiceSendRequest | null>(null), removeAttempt = useRef<VoiceDraftWrite | null>(null), laterAttempt = useRef<DeferredWhen | undefined>(undefined)
  const player = usePreviewAudio(opened?.url ?? null)
  const release = (): void => { if (!restored.current) return; restored.current = false; void window.morse.releaseVoiceCapture(voice.id).catch(() => {}) }

  useEffect(() => {
    alive.current = true
    const unsubscribe = window.morse.onEvent(event => { if (event.type === 'voice-capture-revoked' && event.id === voice.id) { restored.current = false; setOpened(null) } })
    return () => { alive.current = false; unsubscribe(); release() }
  }, [voice.id, revision])
  useEffect(() => {
    if (!opened) return
    const timer = setTimeout(() => { release(); setOpened(null) }, Math.max(0, opened.expiresAt - Date.now()))
    return () => clearTimeout(timer)
  }, [opened])

  async function restore(): Promise<void> {
    if (restored.current) return
    const result = await window.morse.restoreVoiceDraft(accountUid, { chatId, revision, id: voice.id })
    restored.current = true
    if (!alive.current) { release(); throw new Error(tr('대화가 바뀌었습니다.')) }
    if (result.record.revision !== revision || result.preview.id !== voice.id || result.preview.sha256 !== voice.sha256) { release(); throw new Error(tr('보관한 음성이 바뀌었습니다.')) }
    setOpened({ url: result.preview.url, expiresAt: result.preview.expiresAt })
  }
  async function play(): Promise<void> {
    if (opened) { player.toggle(); return }
    if (busy) return
    setBusy('open')
    try { await restore(); player.toggle() }
    catch (reason) { controller.toast(errorText(reason, tr('보관한 음성을 열지 못했습니다.')), 'error') }
    finally { if (alive.current) setBusy(null) }
  }
  async function send(silent = false, later?: DeferredWhen): Promise<void> {
    if (busy) return
    let request = sendAttempt.current
    if (!request) {
      laterAttempt.current = later
      try { request = { id: voice.id, chatId, duration: voice.duration, sha256: voice.sha256, reply: replyBinding(reply()), draftRevision: revision, ...(silent ? { silent: true as const } : {}) } }
      catch (reason) { controller.toast(errorText(reason, tr('답장할 메시지를 불러오는 중이에요. 잠시 후 보내거나 답장을 취소해 주세요.')), 'error'); return }
    }
    setBusy('send'); player.pause()
    try {
      await restore()
      sendAttempt.current = request
      const answer = await trackWrite(window.morse.sendVoiceCapture(accountUid, request, laterAttempt.current))
      if (answer === 'already') controller.toast(tr('이미 보낸 음성 메시지입니다. 처음 고른 방식대로 보냅니다.'))
      else if (laterAttempt.current) queuedToast(laterAttempt.current)
      sendAttempt.current = null; restored.current = false
      onChange(await window.morse.readVoiceDraft(accountUid, chatId).catch(() => ({ chatId, revision: null, voice: null })))
    } catch (reason) {
      // The draft leaves the device once its send is queued.
      const latest = await window.morse.readVoiceDraft(accountUid, chatId).catch(() => null)
      if (latest && latest.revision !== revision) { sendAttempt.current = null; restored.current = false; onChange(latest); return }
      // 2-18 release review R2: as the recording's bar — the way to send is chosen again, the id stays.
      if (laterAttempt.current) { sendAttempt.current = null; laterAttempt.current = undefined }
      controller.toast(errorText(reason, tr('보관한 음성을 보내지 못했습니다.')), 'error')
    } finally { if (alive.current) setBusy(null) }
  }
  async function remove(): Promise<void> {
    if (busy) return
    if (!removeAttempt.current && !await confirmBox({ title: tr('보관한 음성 삭제'), text: tr('이 대화에 보관한 음성을 삭제할까요?'), confirm: tr('삭제'), danger: true })) return
    const request = removeAttempt.current ?? { chatId, expected: revision, revision: crypto.randomUUID(), voice: null }
    removeAttempt.current = request
    setBusy('delete'); player.pause()
    try {
      const next = await trackWrite(window.morse.writeVoiceDraft(accountUid, request))
      removeAttempt.current = null
      release()
      onChange(next)
    } catch (reason) { controller.toast(errorText(reason, tr('보관한 음성을 삭제하지 못했습니다.')), 'error') }
    finally { if (alive.current) setBusy(null) }
  }

  return <div className="voice-record-bar preview" role="group" aria-label={tr('보관한 음성')}>
    <button className="icon-button" aria-label={tr('보관한 음성 삭제')} disabled={Boolean(busy)} onClick={() => { void remove() }}>{busy === 'delete' ? <Spinner size={18} /> : <Trash2 size={20} />}</button>
    <button type="button" className="voice-preview-play" aria-label={player.playing ? tr('일시 정지') : tr('들어보기')} disabled={busy === 'open' || busy === 'send'} onClick={() => { void play() }}>
      {busy === 'open' ? <Spinner size={16} /> : player.playing ? <Pause size={18} /> : <Play size={18} />}
    </button>
    <span className="voice-draft-label">{tr('보관한 음성')}</span>
    <span className="voice-preview-track" aria-hidden="true"><i style={{ width: `${player.progress * 100}%` }} /></span>
    <span className="voice-record-time">{clock(voice.duration)}</span>
    <button className="compose-send" aria-label={tr('보관한 음성 보내기')} disabled={Boolean(busy)} onClick={() => { void send() }}
      onContextMenu={event => { event.preventDefault(); if (!sendAttempt.current) sendMenu(event, accountUid, chatId, (quiet, later) => { void send(quiet, later) }) }}>{busy === 'send' ? <Spinner size={18} /> : <Send size={20} />}</button>
  </div>
}

// Plays the device copy of a voice message that is still waiting to be sent.
export function QueuedVoicePlay({ accountUid, item }: { accountUid: string; item: LocalOutgoing }) {
  const [view, setView] = useState<VoiceQueueView | null>(null), [busy, setBusy] = useState(false)
  const requestId = useRef<string | null>(null)
  const player = usePreviewAudio(view?.url ?? null)
  const release = (): void => { const id = requestId.current; requestId.current = null; setView(null); if (id) void window.morse.releaseQueuedVoice(id).catch(() => {}) }
  useEffect(() => {
    const unsubscribe = window.morse.onEvent(event => { if (event.type === 'queued-voice-revoked' && event.requestId === requestId.current) { requestId.current = null; setView(null) } })
    return () => { unsubscribe(); const id = requestId.current; requestId.current = null; if (id) void window.morse.releaseQueuedVoice(id).catch(() => {}) }
  }, [])
  useEffect(() => {
    if (!view) return
    const timer = setTimeout(release, Math.max(0, view.expiresAt - Date.now()))
    return () => clearTimeout(timer)
  }, [view])
  async function toggle(): Promise<void> {
    const metadata = item.voicePreview
    if (view) { player.toggle(); return }
    if (busy || !metadata) return
    const id = crypto.randomUUID()
    requestId.current = id; setBusy(true)
    try {
      const loaded = await window.morse.openQueuedVoice(accountUid, { id: item.id, chatId: item.chatId, sha256: metadata.sha256, bytes: metadata.bytes, duration: metadata.duration, requestId: id })
      if (requestId.current !== id) { void window.morse.releaseQueuedVoice(id).catch(() => {}); return }
      player.toggle(); setView(loaded)
    } catch (reason) {
      void window.morse.releaseQueuedVoice(id).catch(() => {})
      if (requestId.current === id) requestId.current = null
      controller.toast(errorText(reason, tr('보내는 중인 음성을 열지 못했습니다.')), 'error')
    } finally { setBusy(false) }
  }
  return <button type="button" className="voice-message-play" aria-label={player.playing ? tr('일시 정지') : tr('보내는 중인 음성 듣기')} disabled={busy}
    onClick={event => { event.stopPropagation(); void toggle() }}>{busy ? <Spinner size={16} /> : player.playing ? <Pause size={18} /> : <Play size={18} />}</button>
}
