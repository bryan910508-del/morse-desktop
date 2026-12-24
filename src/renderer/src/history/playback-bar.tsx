import { useEffect, useSyncExternalStore } from 'react'
import { Check, Pause, Play, X } from 'lucide-react'
import { duration as formatDuration } from '../app/format'
import { desktop } from '../app/store'
import { controller } from '../app/ui'
import type { ChatMessage } from '../../../shared/model'
import { tr } from '../../../shared/i18n'
import { keepPlaybackRate, nextPlaybackRate, playbackRateNames, playbackRateText, readPlaybackRate } from './playback-rate'
import { nextVoice, removedFromWindow } from './voice-queue'
import { popupMenu } from '../ui/popup-menu'

// One player for voice messages and round videos (Telegram's Media::Player, iOS MorseChatPlaybackCoordinator):
// starting one pauses the other, and the chat shows a bar with play/pause, the position, the speed and close.
// #71: a voice message is the player's own (tdesktop Media::Player, mainwidget.cpp:902-944): its bytes are copied out of
// the open room into `blob`, so it plays on when its bubble leaves the screen or another chat opens. A one-time voice
// message is not copied — it stays the room's and ends with its bubble. A round video plays in its bubble.
// `room`: the request a one-time voice message plays from — the room's slot, closed when it leaves the player.
export interface Playback { accountUid: string; chatId: string; messageId: string; kind: 'voice' | 'round'; element: HTMLMediaElement; blob?: string; room?: string }

let current: Playback | null = null
// The voice message being fetched for the player, and those that could not be played (their bubbles say so).
let loading: string | null = null
const failed = new Set<string>()
// The open chat's messages as its window holds them, for the next voice message (history-widget.tsx).
let playlist: { accountUid: string; chatId: string; messages: readonly ChatMessage[] } | null = null
// ⑧: the speed last set in the bar (playback-rate.ts), for every voice message and round video after it.
let rate = readPlaybackRate()
let version = 0
// #81 ⓑ: a speed picked from the menu is the bar's speed and is kept, as the click's is.
function setRate(next: number): void {
  rate = next
  keepPlaybackRate(rate)
  if (current) { current.element.defaultPlaybackRate = rate; current.element.playbackRate = rate }
  notify()
}
// tdesktop shows the menu over the button once the pointer rests on it (WithDropdownController); a right click or the menu
// key opens it too. The current speed is marked (FillSpeedMenu's active check, media_player_dropdown.cpp:247-260).
const speedMenuDelay = 300
let hover: ReturnType<typeof setTimeout> | undefined
function openSpeedMenu(button: HTMLElement): void {
  clearTimeout(hover)
  if (!button.isConnected) return
  const box = button.getBoundingClientRect()
  popupMenu.open({ x: box.left, y: box.bottom + 4 }, playbackRateNames.map(point => ({
    label: `${playbackRateText(point.rate)}  ${point.label}`,
    icon: Math.abs(point.rate - rate) < 0.001 ? <Check size={18} /> : <span className="popup-menu-icon-space" aria-hidden />,
    onSelect: () => setRate(point.rate)
  })))
}
const listeners = new Set<() => void>()
const notify = (): void => { version++; for (const listener of [...listeners]) listener() }
const events = ['play', 'pause', 'timeupdate', 'durationchange', 'ratechange'] as const
// A finished voice message hands over to the next one of its chat while that chat is open (media_player_instance.cpp
// :1432-1440, voice-queue.ts); with none — or a round video — the bar closes (mainwidget.cpp:421-436 stopAndClose).
const finished = (event: Event): void => {
  const element = event.currentTarget as HTMLMediaElement
  const ended = current?.element === element ? current : null
  if (!ended || ended.kind !== 'voice') { endPlayback(element); return }
  const next = playlist && playlist.accountUid === ended.accountUid && playlist.chatId === ended.chatId ? nextVoice(playlist.messages, ended.messageId) : null
  endPlayback(element)
  if (next) void playVoice(ended.accountUid, ended.chatId, next)
}

// What leaves the player goes with what it held (1-21 review ①, ③): its listeners, its own copy, and a one-time voice
// message's room slot — whether it ended or another voice message or round video took the player over.
function release(playback: Playback): void {
  const element = playback.element
  element.pause()
  for (const name of events) element.removeEventListener(name, notify)
  element.removeEventListener('ended', finished)
  if (playback.blob) { element.removeAttribute('src'); element.load(); URL.revokeObjectURL(playback.blob) }
  if (playback.room) void window.morse.closeMedia(playback.accountUid, playback.room).catch(() => {})
}
export function startPlayback(next: Playback): void {
  if (current && current.element !== next.element) release(current)
  if (current?.element !== next.element) { for (const name of events) next.element.addEventListener(name, notify); next.element.addEventListener('ended', finished) }
  current = next
  next.element.defaultPlaybackRate = rate; next.element.playbackRate = rate
  notify()
}
export function endPlayback(element: HTMLMediaElement | null): void {
  if (!element || current?.element !== element) return
  release(current)
  current = null
  notify()
}

// The player stops when the window locks or another account becomes the active one (its chats are no longer on screen).
const stillHere = (accountUid: string): boolean => { const snapshot = desktop.value; return Boolean(snapshot && !snapshot.appLock.locked && snapshot.activeAccountUid === accountUid) }
// 1-21 review ④: a video with sound playing in a viewer pauses the player (tdesktop OverlayWidget::playbackPauseMusic,
// media_view_overlay_widget.cpp:6046-6054) — and so nothing ends to go on to the next voice message, which would take
// the room's one media slot from the viewer.
export function pausePlayback(): void { current?.element.pause() }
let watching = false
function watchAccount(): void {
  if (watching) return
  watching = true
  desktop.subscribe(() => {
    const snapshot = desktop.value
    if (current && (snapshot?.appLock.locked || snapshot?.activeAccountUid !== current.accountUid)) endPlayback(current.element)
  })
}

// #71: the open chat's messages, from its window; null when it closes.
// Release security pass ② P3: a voice message removed from the open chat while it plays stops (tdesktop
// media_player_instance.cpp:349-357 itemRemoved → stopAndClear) — the player's own copy no longer plays it on.
export function setVoicePlaylist(accountUid: string, chatId: string, messages: readonly ChatMessage[] | null): void {
  if (messages) {
    const before = playlist
    playlist = { accountUid, chatId, messages }
    if (current && before && before.accountUid === accountUid && before.chatId === chatId && current.accountUid === accountUid && current.chatId === chatId
      && removedFromWindow(before.messages, messages, current.messageId)) endPlayback(current.element)
  } else if (playlist?.accountUid === accountUid && playlist.chatId === chatId) playlist = null
}

// #71: plays a voice message in the player — the bubble's press, or the one after a voice message that ended.
export async function playVoice(accountUid: string, chatId: string, message: ChatMessage): Promise<void> {
  if (current?.kind === 'voice' && current.accountUid === accountUid && current.chatId === chatId && current.messageId === message.id) {
    const element = current.element
    if (element.paused || element.ended) void element.play().catch(() => {}); else element.pause()
    return
  }
  watchAccount()
  const requestId = crypto.randomUUID(), key = message.id
  loading = key; failed.delete(key); notify()
  const kept = !message.attachments?.[0]?.blind
  let blob: string | undefined, started = false
  try {
    const ready = await window.morse.openMedia(accountUid, chatId, { requestId, messageId: message.id, version: message.version, index: 0 })
    if (loading !== key || !ready.url) { if (loading === key) { loading = null; notify() } return }
    // The room's copy is let go at once: the player keeps its own, and the room's one slot is free for a photo.
    if (kept) { try { blob = URL.createObjectURL(await (await fetch(ready.url)).blob()) } finally { void window.morse.closeMedia(accountUid, requestId).catch(() => {}) } }
    // ⑤: locked or another account meanwhile — nothing starts (the player's own stop only sees the store change).
    if (loading !== key || !stillHere(accountUid)) { if (blob) URL.revokeObjectURL(blob); if (loading === key) { loading = null; notify() } if (!kept) void window.morse.closeMedia(accountUid, requestId).catch(() => {}); return }
    const element = new Audio(blob ?? ready.url)
    element.addEventListener('error', () => { failed.add(key); if (current?.element === element) endPlayback(element); else notify() })
    loading = null
    startPlayback({ accountUid, chatId, messageId: message.id, kind: 'voice', element, blob, ...(kept ? {} : { room: requestId }) })
    started = true
    await element.play()
  } catch {
    if (blob && current?.blob !== blob) URL.revokeObjectURL(blob)
    if (!kept && !started) void window.morse.closeMedia(accountUid, requestId).catch(() => {})
    if (loading === key) loading = null
    failed.add(key); notify()
  }
}
// The one-time voice message's bubble left: it is not carried on (Playback.blob).
export function endVoiceOf(messageId: string): void {
  if (current?.kind === 'voice' && current.messageId === messageId && !current.blob) endPlayback(current.element)
}
// A voice bubble's view of the player: 'loading' · 'playing' · 'paused' (in the player, stopped there) · 'error' · 'idle'.
export function voiceState(messageId: string): 'idle' | 'loading' | 'playing' | 'paused' | 'error' {
  if (loading === messageId) return 'loading'
  if (current?.kind === 'voice' && current.messageId === messageId) return current.element.paused || current.element.ended ? 'paused' : 'playing'
  return failed.has(messageId) ? 'error' : 'idle'
}
export function voiceElement(messageId: string): HTMLMediaElement | null {
  return current?.kind === 'voice' && current.messageId === messageId ? current.element : null
}
// Redraws a voice bubble when its own state or played part changes, not on every tick of another message.
export function useVoicePlayback(messageId: string): { state: ReturnType<typeof voiceState>; progress: number; element: HTMLMediaElement | null } {
  const key = useSyncExternalStore(listener => { listeners.add(listener); return () => { listeners.delete(listener) } }, () => {
    const element = voiceElement(messageId)
    const progress = element && Number.isFinite(element.duration) && element.duration > 0 ? Math.round(element.currentTime / element.duration * 360) : 0
    return `${voiceState(messageId)}:${progress}`
  })
  const [state, progress] = key.split(':') as [ReturnType<typeof voiceState>, string]
  return { state, progress: Number(progress) / 360, element: voiceElement(messageId) }
}

// #631: whether this message's round video is in the player — with sound, playing or paused there.
export function useRoundPlayback(messageId: string): boolean {
  return useSyncExternalStore(listener => { listeners.add(listener); return () => { listeners.delete(listener) } }, () => current?.kind === 'round' && current.messageId === messageId)
}

// ⑨: whether this element is the voice message or round video now in the player (playing, or paused there).
export function isCurrentPlayback(element: HTMLMediaElement): boolean { return current?.element === element }

function usePlaybackVersion(): number {
  return useSyncExternalStore(listener => { listeners.add(listener); return () => { listeners.delete(listener) } }, () => version)
}

// #71: the bar is the window's (tdesktop mainwidget.cpp:902-944): it shows in every chat of the account while something
// plays, and its title goes to the message — in its own chat, opened when another is on screen (:957-966).
export function PlaybackBar({ accountUid, chatId }: { accountUid: string; chatId: string }) {
  usePlaybackVersion()
  useEffect(() => { watchAccount() }, [])
  const playback = current
  if (!playback || playback.accountUid !== accountUid) return null
  const element = playback.element
  const length = Number.isFinite(element.duration) ? element.duration : 0
  const playingNow = !element.paused && !element.ended
  const focus = (): void => {
    if (playback.chatId !== chatId) { controller.openChatAt(accountUid, playback.chatId, playback.messageId); return }
    document.querySelector(`[data-message-id="${CSS.escape(playback.messageId)}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }
  return <div className="playback-bar" role="region" aria-label={tr('재생 중')}>
    <button type="button" className="icon-button small" aria-label={playingNow ? tr('일시 정지') : tr('재생')} onClick={() => { if (playingNow) element.pause(); else void element.play().catch(() => {}) }}>
      {playingNow ? <Pause size={16} /> : <Play size={16} />}
    </button>
    <div className="playback-bar-body">
      <button type="button" className="playback-bar-title ellipsis" onClick={focus}>{playback.kind === 'voice' ? tr('음성 메시지') : tr('📹 영상 메시지')}</button>
      <div className="playback-bar-track">
        <input type="range" min={0} max={length || 1} step={0.1} value={Math.min(element.currentTime, length || 1)} aria-label={tr('재생 위치')}
          onChange={event => { element.currentTime = Number(event.target.value) }} />
        <small>{formatDuration(Math.floor(element.currentTime))} / {formatDuration(Math.round(length))}</small>
      </div>
    </div>
    <button type="button" className={`playback-bar-rate${rate !== 1 ? ' active' : ''}`} aria-label={tr('재생 속도')} aria-haspopup="menu" onClick={() => {
      rate = nextPlaybackRate(rate)
      keepPlaybackRate(rate)
      element.defaultPlaybackRate = rate; element.playbackRate = rate
      notify()
    }}
      onMouseEnter={event => { const target = event.currentTarget; hover = setTimeout(() => openSpeedMenu(target), speedMenuDelay) }}
      onMouseLeave={() => clearTimeout(hover)}
      onContextMenu={event => { event.preventDefault(); openSpeedMenu(event.currentTarget) }}
      onKeyDown={event => { if ((event.key === 'F10' && event.shiftKey) || event.key === 'ContextMenu') { event.preventDefault(); openSpeedMenu(event.currentTarget) } }}>{playbackRateText(rate)}</button>
    <button type="button" className="icon-button small" aria-label={tr('닫기')} onClick={() => endPlayback(element)}><X size={16} /></button>
  </div>
}
