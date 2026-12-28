// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 7.2.8, 272f6f5c),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import { useEffect, useRef, useState } from 'react'
import { Lock, Send, X } from 'lucide-react'
import { maxRoundVideoBytes, maxRoundVideoSeconds, roundVideoSide, type RoundVideoFacts } from '../../../shared/round-video'
import { controller } from '../app/ui'
import { errorText } from '../app/format'
import { Spinner } from '../ui/controls'
import { longestVideo, recordTips, takeHold, useLeaveQuestion, useRecordEscape, type HeldRef } from './record-button'
import { useRecordingHere } from './recording-now'
import { tr } from '../../../shared/i18n'
import { captureMessage } from '../app/capture-message'
import { startVoiceRecorder, voiceAudioConstraints } from './voice-capture-format'
import { endResting, lockTakesBars, restRecording, type RestingVideo } from './resting-recording'

// Telegram Desktop's video message recorder (ui/controls/round_video_recorder.cpp): the camera's centre in a
// square of kSide 400, at most kMaxDuration 60 seconds, shown as a circle while it records, with the
// microphone. The frames are drawn onto a 400px canvas, which is what gets recorded, as H.264 and AAC in MP4
// (the video at 2 Mbps as kVideoBitRate; an AAC bitrate set by hand fails in Chromium's encoder, so it keeps its
// own). The thumbnail is Telegram's 320px JPEG at quality 87. The camera and microphone are granted the way a
// voice recording's microphone is: reserved for the open room, active while recording, gone when it ends.
export interface RoundVideoTarget {
  surface: 'chat' | 'inquiry'
  // The room it is recorded in, where it waits when the app's lock takes the bar away (resting-recording.ts).
  place: string
  begin(captureId: string): Promise<unknown>
  activate(captureId: string): Promise<unknown>
  // #754: the recording is over and not sent yet; its camera and microphone end, and it may still be sent.
  rest(captureId: string): Promise<unknown>
  send(captureId: string, bytes: Uint8Array, facts: RoundVideoFacts): Promise<void>
}
const videoTypes = ['video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4']

// resume: the video message the app's lock took this room's bar away from (resting-recording.ts).
export function RoundVideoRecorder({ target, resume, held, onClose }: { target: RoundVideoTarget; resume?: RestingVideo; held?: HeldRef; onClose(): void }) {
  const [phase, setPhase] = useState<'starting' | 'recording' | 'sending' | 'kept'>(resume ? 'kept' : 'starting')
  useRecordingHere(phase === 'starting' || phase === 'recording')
  const phaseRef = useRef(phase); phaseRef.current = phase
  const [elapsed, setElapsed] = useState(resume?.seconds ?? 0), [locked, setLocked] = useState(!held)
  const preview = useRef<HTMLVideoElement | null>(null)
  const captureId = useRef<string>(resume?.id ?? crypto.randomUUID())
  const recorder = useRef<MediaRecorder | null>(null), stream = useRef<MediaStream | null>(null), chunks = useRef<Blob[]>([]), size = useRef(0)
  const started = useRef(0), thumb = useRef(resume?.thumb ?? ''), finished = useRef(Boolean(resume)), alive = useRef(true)
  const ticking = useRef<ReturnType<typeof setInterval> | null>(null)
  // #587: the video whose send was refused, as the voice bar's preview keeps a refused voice message: sent again or thrown away.
  const kept = useRef<{ bytes: Uint8Array; seconds: number } | null>(resume ? { bytes: resume.bytes, seconds: resume.seconds } : null)
  // #754: kept because it reached its longest length, not because a send was refused.
  const [rested, setRested] = useState(resume?.rested ?? false)
  // #869: it waits here, stopped by itself (true) or refused (false), null while it is anything else; and whether the app's lock took this bar off the screen:
  // then it goes to rest instead of ending.
  const idle = useRef<boolean | null>(resume ? resume.rested : null), away = useRef(false), place = useRef(target.place)
  const closeRef = useRef(onClose); closeRef.current = onClose
  const targetRef = useRef(target); targetRef.current = target

  const report = (step: string, reason?: unknown, detail?: string): void => {
    window.morse.recordVoiceStep({ surface: targetRef.current.surface, step, ...(reason instanceof Error ? { name: reason.name } : {}), ...(detail ? { detail } : {}) })
  }
  const stopTracks = (): void => { stream.current?.getTracks().forEach(track => track.stop()); stream.current = null }
  const cancel = (message?: string): void => {
    if (finished.current) return
    finished.current = true
    const current = recorder.current; recorder.current = null
    if (current) { current.ondataavailable = null; current.onstop = null; if (current.state !== 'inactive') current.stop() }
    stopTracks(); chunks.current = []
    void window.morse.releaseVoiceCapture(captureId.current).catch(() => {})
    if (message) controller.toast(message, 'error')
    if (alive.current) closeRef.current()
  }
  const wait = (stopped: boolean): void => {
    idle.current = stopped
    if (alive.current) { setRested(stopped); setPhase('kept') } else if (away.current) rest(); else discard()
  }
  const rest = (): void => {
    if (kept.current) restRecording(place.current, { kind: 'video', id: captureId.current, bytes: kept.current.bytes, seconds: kept.current.seconds, thumb: thumb.current, rested: idle.current === true })
  }
  const done = (): void => { endResting(captureId.current); idle.current = null; kept.current?.bytes.fill(0); kept.current = null; if (alive.current) closeRef.current() }
  const discard = (): void => { void window.morse.releaseVoiceCapture(captureId.current).catch(() => {}); done() }
  const deliver = async (): Promise<void> => {
    const video = kept.current
    if (!video) return
    setPhase('sending'); setRested(false); idle.current = null
    try { await targetRef.current.send(captureId.current, video.bytes, { duration: video.seconds, thumb: thumb.current }); report('sent'); done() }
    catch (reason) {
      report('send-failed', reason)
      if (!away.current) controller.toast(errorText(reason, tr('영상 메시지를 보내지 못했습니다.')), 'error')
      wait(false)
    }
  }
  const send = (): void => { if (phaseRef.current === 'kept') void deliver(); else end('send') }
  const end = (mode: 'send' | 'review'): void => {
    const current = recorder.current
    if (!current || finished.current) return
    const seconds = Math.min(maxRoundVideoSeconds, (performance.now() - started.current) / 1000)
    if (seconds < .5) { cancel(); if (!away.current) controller.toast(recordTips.holdVideo); return }
    finished.current = true; setPhase('sending')
    // The clock stops where the recording does, while it is uploaded and sent.
    if (ticking.current) { clearInterval(ticking.current); ticking.current = null }
    setElapsed(seconds)
    current.onstop = () => {
      stopTracks()
      void (async () => {
        const bytes = new Uint8Array(await new Blob(chunks.current, { type: 'video/mp4' }).arrayBuffer())
        chunks.current = []; kept.current = { bytes, seconds }
        if (mode === 'send') { await deliver(); return }
        try { await targetRef.current.rest(captureId.current) }
        catch (reason) { report('rest-failed', reason); controller.toast(tr('녹화를 더 이상 사용할 수 없어 닫았습니다.'), 'error'); discard(); return }
        report('rested'); wait(true)
      })()
    }
    current.stop()
  }
  const actions = useRef({ send, end, cancel, discard, rest }); actions.current = { send, end, cancel, discard, rest }
  useLeaveQuestion((locked && phase === 'recording') || phase === 'kept', tr('찍은 영상 메시지를 버릴까요?'))
  useRecordEscape(phase === 'kept', false, tr('찍은 영상 메시지를 버릴까요?'), () => { if (phaseRef.current === 'kept') discard(); else cancel() })

  useEffect(() => {
    if (!held) return
    return takeHold(held, {
      release: go => {
        // Let go after it had stopped at its longest length: it waits to be sent by hand (voice-record.tsx).
        if (finished.current) return
        if (!go) { actions.current.cancel(); return }
        if (!recorder.current) { actions.current.cancel(); controller.toast(recordTips.holdVideo); return }
        actions.current.send()
      },
      lock: () => setLocked(true)
    })
  }, [held])

  useEffect(() => {
    alive.current = true
    let stopDrawing = (): void => {}, tick: ReturnType<typeof setInterval> | undefined, limit: ReturnType<typeof setTimeout> | undefined
    // #754: a left, covered or hidden window ends nothing, as the voice's bar (voice-record.tsx). The camera is still drawn there: the
    // main process keeps this page drawing while a video message records (voice-captures.ts drawing).
    const unsubscribe = window.morse.onEvent(event => {
      // #854: the computer's lock stops it, and it waits in its bar to be sent by hand.
      if (event.type === 'voice-capture-locked' && event.id === captureId.current && !finished.current) {
        report('locked'); if (recorder.current) actions.current.end('review'); else actions.current.cancel(tr('녹화를 더 이상 사용할 수 없어 닫았습니다.')); return
      }
      if (event.type === 'voice-capture-revoked' && event.id === captureId.current && !finished.current) { report('grant-revoked'); actions.current.cancel(tr('녹화를 더 이상 사용할 수 없어 닫았습니다.')) }
    })
    if (!resume) void (async () => {
      try {
        const mimeType = typeof MediaRecorder === 'undefined' ? undefined : videoTypes.find(type => MediaRecorder.isTypeSupported(type))
        if (!mimeType) { report('recorder-unsupported'); throw new Error(tr('이 환경에서는 영상 메시지(MP4)를 녹화할 수 없습니다.')) }
        try { await targetRef.current.begin(captureId.current) } catch (reason) { report('begin-failed', reason); throw reason }
        if (finished.current) return
        let input: MediaStream
        try {
          // Review 11-30 19:3x ②: the voice's raw sound (voice-capture-format.ts) and a 720 camera for the 400 px square.
          input = await navigator.mediaDevices.getUserMedia({ audio: voiceAudioConstraints, video: { height: { ideal: 720 }, facingMode: 'user' } })
        } catch (reason) { report('mic-open-failed', reason); throw reason }
        if (finished.current) { input.getTracks().forEach(track => track.stop()); return }
        stream.current = input
        if (input.getVideoTracks().length !== 1 || input.getAudioTracks().length !== 1) throw new Error(tr('카메라와 마이크를 하나씩 확인해 주세요.'))
        try { await targetRef.current.activate(captureId.current) } catch (reason) { report('activate-failed', reason); throw reason }
        if (finished.current) return
        const camera = preview.current
        if (!camera) throw new Error(tr('녹화 화면을 준비하지 못했습니다.'))
        camera.srcObject = input
        await camera.play().catch(() => {})
        // The recorded square: the middle of the camera picture, scaled to 400px, smoothed high and mirrored as the circle shows
        // it — tdesktop mirrors the recorded frame (round_video_recorder.cpp:781), so the sender and the receiver see the same.
        const canvas = document.createElement('canvas'); canvas.width = canvas.height = roundVideoSide
        const context = canvas.getContext('2d')
        if (!context) throw new Error(tr('녹화 화면을 준비하지 못했습니다.'))
        context.imageSmoothingEnabled = true
        context.imageSmoothingQuality = 'high'
        context.setTransform(-1, 0, 0, 1, roundVideoSide, 0)
        const paint = (): void => {
          const width = camera.videoWidth, height = camera.videoHeight
          if (!width || !height) return
          const side = Math.min(width, height)
          context.drawImage(camera, (width - side) / 2, (height - side) / 2, side, side, 0, 0, roundVideoSide, roundVideoSide)
        }
        // Review 11-30 19:3x ②: drawn once per camera frame (a 33 ms timer drops or doubles them); a timer only where the
        // frame callback is missing.
        paint()
        if (typeof camera.requestVideoFrameCallback === 'function') {
          let handle = 0, drawing = true
          const frame = (): void => { if (!drawing) return; paint(); handle = camera.requestVideoFrameCallback(frame) }
          handle = camera.requestVideoFrameCallback(frame)
          stopDrawing = () => { drawing = false; camera.cancelVideoFrameCallback(handle) }
        } else { const draw = setInterval(() => paint(), 1000 / 30); stopDrawing = () => clearInterval(draw) }
        started.current = performance.now()
        startVoiceRecorder(new MediaStream([...canvas.captureStream(30).getVideoTracks(), ...input.getAudioTracks()]), mimeType, {
          use: next => { recorder.current = next },
          data: event => {
            if (!event.data.size) return
            size.current += event.data.size
            if (size.current >= maxRoundVideoBytes || chunks.current.length >= 512) { report('size-limit'); actions.current.cancel(tr('영상 메시지 크기 한도를 넘었습니다.')); return }
            chunks.current.push(event.data)
          },
          error: () => { report('recorder-error'); actions.current.cancel(tr('녹화 중 오류가 발생했습니다.')) },
          step: (step, detail) => report(step, undefined, detail)
        }, 1000, { videoBitsPerSecond: 2_000_000 })
        setPhase('recording'); report('recording-started')
        // Telegram's kThumbnailSize 320 at kThumbnailQuality 87, from a frame just after the start.
        setTimeout(() => {
          try {
            const small = document.createElement('canvas'); small.width = small.height = 320
            small.getContext('2d')?.drawImage(canvas, 0, 0, 320, 320)
            const data = small.toDataURL('image/jpeg', .87), prefix = 'data:image/jpeg;base64,'
            if (data.startsWith(prefix)) thumb.current = data.slice(prefix.length)
          } catch { /* A video message without a thumbnail still plays; the circle shows its first frame. */ }
        }, 400)
        tick = setInterval(() => setElapsed((performance.now() - started.current) / 1000), 100)
        ticking.current = tick
        limit = setTimeout(() => { if (phaseRef.current !== 'recording') return; actions.current.end('review'); controller.toast(longestVideo()) }, maxRoundVideoSeconds * 1000)
      } catch (reason) { actions.current.cancel(captureMessage(reason, 'video', tr('녹화를 시작하지 못했습니다.'))) }
    })()
    return () => {
      alive.current = false
      unsubscribe()
      stopDrawing(); clearInterval(tick); clearTimeout(limit)
      away.current = lockTakesBars()
      if (idle.current !== null) { if (away.current) actions.current.rest(); else actions.current.discard() }
      // One still being finished or sent goes to rest at its own end.
      else if (away.current && recorder.current) actions.current.end('review')
      else actions.current.cancel()
    }
  }, [])

  const seconds = Math.min(maxRoundVideoSeconds, elapsed)
  const ring = 2 * Math.PI * 48
  return <div className="round-record" role="status" aria-label={tr('영상 메시지 녹화')}>
    <div className="round-record-circle">
      <video ref={preview} muted playsInline />
      {phase === 'kept' && thumb.current && <img src={`data:image/jpeg;base64,${thumb.current}`} alt="" />}
      <svg className="round-video-ring" viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="48" style={{ strokeDasharray: ring, strokeDashoffset: ring * (1 - seconds / maxRoundVideoSeconds) }} /></svg>
      {(phase === 'starting' || phase === 'sending') && <span className="round-video-icon"><Spinner size={24} /></span>}
    </div>
    <div className={`voice-record-bar${locked ? '' : ' held'}`}>
      <span className="voice-record-dot" />
      <span className="voice-record-time">{Math.floor(seconds / 60)}:{String(Math.floor(seconds % 60)).padStart(2, '0')},{Math.floor((seconds % 1) * 10)}</span>
      <span className="voice-record-hint">{phase === 'starting' ? tr('카메라를 준비하고 있습니다…') : phase === 'sending' ? tr('보내는 중…') : phase === 'kept' && !rested ? tr('보내지 못했어요. 다시 보내거나 지울 수 있어요.') : locked || rested ? tr('Esc를 누르면 취소됩니다') : recordTips.held}</span>
      {locked || phase === 'kept' ? <>
        <button className="icon-button" aria-label={tr('녹화 취소')} disabled={phase === 'sending'} onClick={() => { if (phase === 'kept') discard(); else cancel() }}><X size={22} /></button>
        <button className="compose-send" aria-label={tr('영상 메시지 보내기')} disabled={phase !== 'recording' && phase !== 'kept'} onClick={send}>{phase === 'sending' ? <Spinner size={18} /> : <Send size={20} />}</button>
      </> : <span className="voice-record-lock" aria-hidden="true"><Lock size={18} /></span>}
    </div>
  </div>
}
