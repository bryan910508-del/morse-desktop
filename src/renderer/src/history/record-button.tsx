// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 7.2.8, 272f6f5c),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import { useEffect, useRef } from 'react'
import { Mic, Video } from 'lucide-react'
import { controller, guardLeaving } from '../app/ui'
import { confirmBox } from '../ui/layers'
import { useShortcut } from '../app/shortcuts'
import { desktop, useDesktop } from '../app/store'
import { errorText } from '../app/format'
import { tr } from '../../../shared/i18n'
import { recordModeFor, recordTipAfterSwitch, useRecordAvailability, type RecordAvailability, type RecordMode } from './record-availability'

// Telegram Desktop's record button (history_widget.cpp, history_view_voice_record_bar.cpp): a click switches
// between a voice and a video message and the choice is kept (Core::Settings::recordVideoMessages), a press
// held down records, releasing inside the compose area sends, releasing outside cancels, and dragging up locks
// the recording so the button can be let go. Telegram starts recording at the press and treats a very short
// one as the click; here the microphone opens only once the press has lasted a quarter of a second, so a
// click never lights the system's recording indicator. The result on screen is the same.
export interface HeldRecording { release(send: boolean): void; lock(): void }
// The recording bar fills in `api` when it mounts; a release that comes before that waits in `pending`, and so does a lock.
export interface HeldRef { api: HeldRecording | null; pending: boolean | 'lock' | null }
export function takeHold(held: HeldRef, api: HeldRecording): () => void {
  held.api = api
  if (held.pending === 'lock') api.lock(); else if (held.pending !== null) api.release(held.pending)
  return () => { held.api = null }
}
export const longestVoice = (): string => tr('음성 메시지는 1분까지 녹음할 수 있어요. 듣고 나서 보내 주세요.')
export const longestVideo = (): string => tr('영상 메시지는 1분까지 찍을 수 있어요. 보고 나서 보내 주세요.')
// #854 (47): one that is finished and being listened to is asked about before Escape throws it away (tdesktop VoiceRecordBar::showDiscardBox); one still
// recording goes at once, as its bar says.
export function useRecordEscape(finished: boolean, busy: boolean, question: string, drop: () => void): void {
  const latest = useRef(drop); latest.current = drop
  useShortcut(40, command => {
    if (command !== 'back' || busy) return false
    if (finished) void confirmBox({ text: question, confirm: tr('버리기'), danger: true }).then(yes => { if (yes) latest.current() })
    else drop()
    return true
  })
}
// gaps-41 V1: the same question before the room goes, while it is locked or listened to.
export function useLeaveQuestion(on: boolean, question: string): void {
  useEffect(() => {
    if (!on) return
    return guardLeaving(() => confirmBox({ text: question, confirm: tr('버리기'), danger: true }))
  }, [on, question])
}
export type { RecordMode } from './record-availability'

const holdMs = 250, lockDistance = 70

// lng_record_voice_tip, lng_record_video_tip, lng_record_hold_tip, lng_record_cancel, in Korean.
export const recordTips = {
  voice: tr('길게 눌러 음성을 녹음하세요. 한 번 누르면 영상 메시지로 바뀝니다.'),
  video: tr('길게 눌러 영상을 녹화하세요. 한 번 누르면 음성 메시지로 바뀝니다.'),
  // #865: without a camera a click does not turn the button into a video one, and a video message let go of too soon has words of its own.
  voiceOnly: tr('길게 눌러 음성을 녹음하세요.'),
  hold: tr('음성 메시지를 녹음하려면 마우스 버튼을 누르고 있으세요.'),
  holdVideo: tr('영상 메시지를 녹화하려면 마우스 버튼을 누르고 있으세요.'),
  held: tr('놓으면 보내기 · 위로 밀면 잠금 · 이 영역 밖에서 놓으면 취소')
}

// B401, tdesktop recordingTipRequests (history_widget.cpp:1406-1422): a click always turns the kept choice over, as
// Telegram does, whether or not a camera is there now; the button shows video only while both devices are there
// (recordModeFor), so a computer without a camera keeps the voice button and is told to hold it.
export async function switchRecordMode(recordVideoMessages: boolean, availability: RecordAvailability): Promise<void> {
  const next = !recordVideoMessages
  try {
    desktop.replace(await window.morse.updatePreferences({ recordVideoMessages: next }))
    controller.toast(recordTips[recordTipAfterSwitch(next, availability)])
  } catch (reason) { controller.toast(errorText(reason, tr('설정을 저장하지 못했습니다.')), 'error') }
}

// What a compose area's record button is: the kept choice, what the computer can record, and so the mode it records in.
export interface RecordChoice { recordVideoMessages: boolean; availability: RecordAvailability; mode: RecordMode }
export function useRecordChoice(): RecordChoice {
  const recordVideoMessages = useDesktop(snapshot => snapshot?.preferences.recordVideoMessages ?? false)
  const availability = useRecordAvailability()
  return { recordVideoMessages, availability, mode: recordModeFor(recordVideoMessages, availability) }
}

export function RecordButton({ choice, disabled, area, onHold }: { choice: RecordChoice; disabled: boolean; area(): Element | null; onHold(held: HeldRef): void }) {
  const { mode } = choice
  const press = useRef<{ finish(): void; holding(): boolean } | null>(null)
  const latest = useRef({ choice, area, onHold }); latest.current = { choice, area, onHold }
  // The button gives way to the recording bar as soon as a hold starts, so a press being held keeps listening
  // for its release after the button is gone; only a press that has not become a hold ends with the button.
  useEffect(() => () => { if (press.current && !press.current.holding()) press.current.finish() }, [])
  const down = (event: React.PointerEvent<HTMLButtonElement>): void => {
    if (disabled || event.button !== 0 || press.current) return
    event.preventDefault()
    const held: HeldRef = { api: null, pending: null }
    const start = { x: event.clientX, y: event.clientY }
    let holding = false, locked = false
    const timer = setTimeout(() => { holding = true; latest.current.onHold(held) }, holdMs)
    const inside = (x: number, y: number): boolean => {
      const rect = latest.current.area()?.getBoundingClientRect()
      return Boolean(rect && x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom)
    }
    const release = (send: boolean): void => { if (held.api) held.api.release(send); else held.pending = send }
    const move = (next: PointerEvent): void => {
      if (!holding || locked || start.y - next.clientY < lockDistance) return
      locked = true; held.api?.lock()
    }
    const up = (next: PointerEvent): void => {
      finish()
      if (!holding) { void switchRecordMode(latest.current.choice.recordVideoMessages, latest.current.choice.availability); return }
      if (!locked) release(inside(next.clientX, next.clientY))
    }
    const interrupted = (): void => { finish(); if (holding && !locked) release(false) }
    // #754: the window left while the button is held. The release may never reach this window, so the recording goes on locked.
    const left = (): void => { finish(); if (holding && !locked) { locked = true; if (held.api) held.api.lock(); else held.pending = 'lock' } }
    const finish = (): void => {
      clearTimeout(timer)
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', interrupted); window.removeEventListener('blur', left)
      press.current = null
    }
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', interrupted); window.addEventListener('blur', left)
    press.current = { finish, holding: () => holding }
  }
  // #899: from the keyboard it records what its name says, locked from the start, as tdesktop's own key does (startRecordingAndLock,
  // history_view_voice_record_bar.cpp:2578; there a press of the button that is not the mouse's changes nothing, history_widget.cpp sendButtonClicked). It changed voice to video.
  const record = (): void => onHold({ api: null, pending: 'lock' })
  const label = mode === 'video' ? tr('영상 메시지') : tr('음성 메시지')
  return <button type="button" className="icon-button compose-mic" aria-label={tr('{0} 녹음', [label])} title={mode === 'video' ? recordTips.video : choice.availability === 'videoAndAudio' ? recordTips.voice : recordTips.voiceOnly} disabled={disabled}
    onPointerDown={down} onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); if (!disabled && !event.repeat && !press.current) record() } }}>
    {mode === 'video' ? <Video size={22} /> : <Mic size={22} />}
  </button>
}
