import { useSyncExternalStore } from 'react'
import type { VoiceCapturePreview } from '../../../shared/voice-capture'
import type { InquiryVoiceSend } from '../channels/inquiry-voice'
import { desktop } from '../app/store'

// #869 (review 12-24 18:0x): the app's own lock draws its screen in place of the room, and the bar of an inquiry's voice or of a video message went with it
// — and what was in it. It waits here, in this window's memory alone, and its room's bar takes it up when the room is drawn again: tdesktop only hides
// its widgets behind the passcode (MainWindow::setupPasscodeLock, _main->hide()), and has no other place for one either. A chat's voice has a place of
// its own (its kept voice, #854). Quitting the app ends it.
export interface RestingVoice { kind: 'voice'; id: string; capture: VoiceCapturePreview; duration: number; waveform: number[]; attempt: InquiryVoiceSend | null
  // Under the lock yet: its time to be listened to has not begun (voice-captures.ts unlock).
  held: boolean }
export interface RestingVideo { kind: 'video'; id: string; bytes: Uint8Array; seconds: number; thumb: string
  // It stopped by itself; false: a send of it was refused.
  rested: boolean }
export type RestingRecording = RestingVoice | RestingVideo

const waiting = new Map<string, { place: string; recording: RestingRecording }>(), listeners = new Set<() => void>()
const changed = (): void => { for (const listener of [...listeners]) listener() }
export const restingPlace = (accountUid: string, kind: 'chat' | 'inquiry', id: string): string => `${accountUid}\n${kind}\n${id}`
// The bar is being taken away by the lock, not closed by the person.
export const lockTakesBars = (): boolean => desktop.value?.appLock.locked === true

let stops: (() => void)[] = []
function watch(): void {
  if (stops.length || !waiting.size) return
  stops = [window.morse.onEvent(event => {
    if (event.type !== 'voice-capture-back' && event.type !== 'voice-capture-revoked') return
    const entry = waiting.get(event.id)
    // A video message's grant ends as soon as it has stopped; only a voice stays with the main process.
    if (entry?.recording.kind !== 'voice') return
    if (event.type === 'voice-capture-revoked') { waiting.delete(event.id); release(); changed(); return }
    waiting.set(event.id, { ...entry, recording: { ...entry.recording, held: false, capture: { ...entry.recording.capture, expiresAt: event.expiresAt } } }); changed()
  }), desktop.subscribe(() => {
    // Signed out, also from the lock screen, or another account shown: what was left in its rooms is not kept, as its bars are not.
    if (!desktop.value) return
    const uid = desktop.value.activeAccountUid
    const others = [...waiting].filter(([, entry]) => entry.place.split('\n')[0] !== uid)
    for (const [id, entry] of others) { if (entry.recording.kind === 'video') entry.recording.bytes.fill(0); waiting.delete(id) }
    if (others.length) { release(); changed() }
  })]
}
function release(): void { if (waiting.size) return; for (const stop of stops) stop(); stops = [] }

export function restRecording(place: string, recording: RestingRecording): void { waiting.set(recording.id, { place, recording }); watch(); changed() }
// Sent, thrown away, or ended.
export function endResting(id: string): void { if (waiting.delete(id)) { release(); changed() } }
export function restingAt(place: string): RestingRecording | null { for (const entry of waiting.values()) if (entry.place === place) return entry.recording; return null }
const subscribe = (listener: () => void): (() => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
export function useResting(place: string): RestingRecording | null { return useSyncExternalStore(subscribe, () => restingAt(place)) }
