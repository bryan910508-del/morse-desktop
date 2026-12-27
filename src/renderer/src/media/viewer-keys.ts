import { useEffect, useSyncExternalStore, useRef, useState } from 'react'
import { viewerWindowOf } from './viewer-place'
import { letterKey } from '../../../shared/shortcuts'

// B301: the keys tdesktop's media viewer puts a video full screen with — Ctrl+F (media_view_overlay_widget.cpp:8739-8741)
// and Ctrl/Alt+Enter (:7325-7329); ⌘ on macOS. Esc leaves the full screen (:7385-7386) before it would close the viewer.
interface Key { key: string; code?: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean }
export function videoFullScreenKey(event: Key): boolean {
  if (event.shiftKey) return false
  if (event.key === 'Enter') return event.ctrlKey || event.metaKey || event.altKey
  return (event.ctrlKey || event.metaKey) && !event.altKey && letterKey(event, 'f')
}
// #466: tdesktop's viewer copies its photo on ⌘/Ctrl+C whatever was chosen elsewhere (media_view_overlay_widget.cpp:7413-7416).
// Words chosen in the viewer itself (its caption) come first, as tdesktop's copyRecognitionSelection; words chosen in the
// chat stay chosen behind the viewer, and the key copied those again.
export function viewerCopyKey(event: Key, root: HTMLElement | null, chosen: Selection | null = window.getSelection()): boolean {
  if ((!event.ctrlKey && !event.metaKey) || event.altKey || !letterKey(event, 'c')) return false
  return !(chosen?.toString() && root?.contains(chosen.anchorNode))
}
// #466: every key of the window is the viewer's there (:7900); here they reach it through the control that has the
// keyboard. When that control goes away under it — «next» at the last photo, «copy» while the next photo is not ready — or
// cannot be pressed any more, the page's body has the keyboard and no key did anything: the viewer takes it back.
export function keepKeyboard(root: HTMLElement | null, doc: Pick<Document, 'activeElement' | 'body' | 'fullscreenElement'> = document): void {
  if (!root || doc.fullscreenElement) return
  const held = doc.activeElement
  if (!held || held === doc.body || (root.contains(held) && held.matches(':disabled'))) root.focus({ preventScroll: true })
}
export function useViewerKeyboard(root: { current: HTMLElement | null }): void { useEffect(() => keepKeyboard(root.current, root.current?.ownerDocument)) }
// #466 (the user 12-21: the key copies the photo at once, whatever): a press while the photo is on its way is kept for that
// photo and copies it when it is there; the ring says it is coming. tdesktop does nothing then (copyMedia :3754). Another
// photo shown lets the press go for good, and the press carries what the clipboard was at (main clipboardMark), so what
// was copied meanwhile — here or in another app — is not overwritten by a photo that comes late.
export class HeldCopy {
  private held: { photo: string; mark: Promise<string> } | null = null
  press(photo: string, there: boolean, mark: () => Promise<string> = () => window.morse.clipboardMark()): boolean {
    this.held = there ? null : this.held?.photo === photo ? this.held : { photo, mark: mark() }
    this.held?.mark.catch(() => {})
    return there
  }
  shown(photo: string): void { if (this.held && this.held.photo !== photo) this.held = null }
  taken(photo: string): Promise<string> | null { const held = this.held; this.held = null; return held?.photo === photo ? held.mark : null }
}
// #516: in the viewer's own window the system is not asked — on macOS that window cannot be full screen, and Chromium's request
// never answered (Phase1 12-22 15:56). tdesktop's OverlayWidget::playbackToggleFullScreen (media_view_overlay_widget.cpp:6429-6445)
// grows the video to the viewer's whole screen inside the viewer (_fullScreenVideo); a windowed viewer fills the screen first.
let filled = false
const fillListeners = new Set<() => void>()
export function videoFilled(): boolean { return filled }
export function setVideoFilled(on: boolean): void { if (filled === on) return; filled = on; for (const listener of [...fillListeners]) listener() }
function onVideoFilled(listener: () => void): () => void { fillListeners.add(listener); return () => { fillListeners.delete(listener) } }
export function useVideoFilled(): boolean { return useSyncExternalStore(onVideoFilled, videoFilled) }
export interface ViewerPlace { fullScreen: boolean; toggleFullScreen: (() => void) | null }
// The video in full screen, or out of it; a double-click on a video with its own controls does the same in Chromium.
export function toggleVideoFullScreen(video: HTMLElement | null, doc: Pick<Document, 'fullscreenElement' | 'exitFullscreen'> = video?.ownerDocument ?? document, place?: ViewerPlace): void {
  if (place?.toggleFullScreen) {
    if (!filled && !place.fullScreen) place.toggleFullScreen()
    setVideoFilled(!filled)
    return
  }
  if (doc.fullscreenElement) void doc.exitFullscreen().catch(() => {})
  else if (video) void video.requestFullscreen().catch(() => {})
}
// While a video is full screen the keyboard is on the page's body, outside the viewer, and after it the same (Phase1:
// Ctrl+Enter did nothing in either). While full screen its own keys take it out again, from anywhere on the page; when
// it ends, the viewer takes the keyboard back.
export function useFocusAfterFullScreen(root: { current: HTMLElement | null }): void {
  useEffect(() => {
    // #516: the viewer may be in a window of its own.
    const document = root.current?.ownerDocument ?? globalThis.document
    const back = (): void => { if (!document.fullscreenElement && root.current && !root.current.contains(document.activeElement)) root.current.focus({ preventScroll: true }) }
    const key = (event: KeyboardEvent): void => {
      if (!document.fullscreenElement || !videoFullScreenKey(event)) return
      event.preventDefault(); event.stopPropagation()
      void document.exitFullscreen().catch(() => {})
    }
    document.addEventListener('fullscreenchange', back)
    document.addEventListener('keydown', key, true)
    return () => { document.removeEventListener('fullscreenchange', back); document.removeEventListener('keydown', key, true) }
  }, [root])
}
// Esc while the video is full screen leaves the full screen only (true: handled, the viewer stays open). Chromium ends
// an element's full screen on Esc itself and then hands the same Esc to the page (Phase1: it closed the viewer too), so
// an Esc just after the full screen ended is that one, and is taken as well.
let leftAt = Number.NEGATIVE_INFINITY
const watching = new WeakSet<object>()
export const escapeAfterFullScreenMs = 600
export function noteFullScreenLeft(at: number): void { leftAt = at }
function watch(doc: object): void {
  if (watching.has(doc) || !('addEventListener' in doc)) return
  watching.add(doc)
  const document = doc as Document
  document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement) noteFullScreenLeft(performance.now()) })
}
export function leaveFullScreenOnEscape(key: string, doc: Pick<Document, 'fullscreenElement' | 'exitFullscreen'> = viewerWindowOf()?.document ?? document, now = typeof performance === 'undefined' ? 0 : performance.now()): boolean {
  watch(doc)
  if (key !== 'Escape') return false
  if (filled) { setVideoFilled(false); return true }
  if (doc.fullscreenElement) { void doc.exitFullscreen().catch(() => {}); return true }
  return now - leftAt < escapeAfterFullScreenMs
}
// tdesktop OverlayWidget::handleKeyPress (media_view_overlay_widget.cpp:7417-7424): Enter, Return and Space pause or
// resume the playing video, and never close the viewer. The keyboard starts on the viewer itself (data-autofocus on its
// root), and a button a click left focused («다음») does not take the key either; one reached with Tab still does, and a
// text field (a story's reply) keeps its own keys. Ctrl/⌘/Alt+Enter is the full screen (videoFullScreenKey).
interface PlayTarget { tagName?: string; isContentEditable?: boolean; matches?(selector: string): boolean }
export function viewerPlayKey(event: Key & { isComposing?: boolean; target: unknown }): boolean {
  if (event.key !== ' ' && event.key !== 'Enter') return false
  if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return false
  const target = event.target as PlayTarget | null
  const tag = target?.tagName?.toUpperCase() ?? ''
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) return false
  if ((tag === 'BUTTON' || tag === 'A') && target?.matches?.(':focus-visible')) return false
  return true
}
// OverlayWidget::playbackPauseResume: a paused (or ended) video plays, a playing one pauses.
export function toggleViewerPlayback(player: Pick<HTMLMediaElement, 'paused' | 'play' | 'pause'> | null): void {
  if (!player) return
  if (player.paused) void player.play().catch(() => {})
  else player.pause()
}

// P2 gaps-6 #8 (review 12-05 10:05): tdesktop's keys for a playing video (OverlayWidget::handleKeyPress,
// media_view_overlay_widget.cpp:7330-7404 @42f8a36d4) — K pauses or resumes, J and L go ten seconds back or on
// (kSeekTimeMsLong :209); in full screen 0 starts over, 1–9 start at 10–90 % (restartAtProgress) and ←/→ go five seconds
// (kSeekTimeMs :208), where outside it they change the item. By the key's place, so a Korean layout works. tdesktop's
// frame steps (, .) and Space held for speed are below (review 12-05 13:28 ①).
export type VideoKeyAction = { kind: 'toggle' } | { kind: 'seek'; by: number } | { kind: 'at'; fraction: number }
export function videoKeyAction(event: Key & { isComposing?: boolean }, fullScreen: boolean): VideoKeyAction | null {
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.isComposing) return null
  if (event.code === 'KeyK') return { kind: 'toggle' }
  if (event.code === 'KeyJ') return { kind: 'seek', by: -10 }
  if (event.code === 'KeyL') return { kind: 'seek', by: 10 }
  if (!fullScreen) return null
  if (event.key === 'ArrowLeft') return { kind: 'seek', by: -5 }
  if (event.key === 'ArrowRight') return { kind: 'seek', by: 5 }
  const digit = /^Digit([0-9])$/.exec(event.code ?? '')
  return digit ? { kind: 'at', fraction: Number(digit[1]) / 10 } : null
}
// A seek stays inside the video; a start-at plays from there (restartAtProgress). A stream with no known length is not moved.
export function applyVideoKey(player: Pick<HTMLMediaElement, 'paused' | 'play' | 'pause' | 'currentTime' | 'duration'> | null, action: VideoKeyAction): void {
  if (!player) return
  if (action.kind === 'toggle') { toggleViewerPlayback(player); return }
  const length = player.duration
  if (!Number.isFinite(length) || length <= 0) return
  if (action.kind === 'seek') { player.currentTime = Math.min(length, Math.max(0, player.currentTime + action.by)); return }
  player.currentTime = length * action.fraction
  if (player.paused) void player.play().catch(() => {})
}
// The keys reach the viewer's root, except while its video is full screen, when the keyboard is on the page's body
// (useFocusAfterFullScreen): then they are taken from the document. Outside full screen `fullScreen` says whether the
// viewer's window is (viewer-window.ts).
export function useVideoKeys(player: { current: HTMLMediaElement | null }, fullScreen: boolean): (event: Key & { isComposing?: boolean; preventDefault(): void; stopPropagation(): void }) => boolean {
  const stepper = useRef<FrameStepper | null>(null)
  stepper.current ??= new FrameStepper(() => player.current)
  useEffect(() => () => stepper.current?.dispose(), [])
  const take = (event: Key & { isComposing?: boolean; preventDefault(): void; stopPropagation(): void }, inFullScreen: boolean): boolean => {
    if (!player.current) return false
    const step = frameStepKey(event, player.current.paused)
    if (step) { event.preventDefault(); event.stopPropagation(); stepper.current?.push(step); return true }
    const action = videoKeyAction(event, inFullScreen)
    if (!action) return false
    event.preventDefault(); event.stopPropagation()
    applyVideoKey(player.current, action)
    return true
  }
  useEffect(() => {
    // #516: the viewer may be in a window of its own.
    const document = viewerWindowOf()?.document ?? globalThis.document
    const key = (event: KeyboardEvent): void => {
      if (!player.current || document.fullscreenElement !== player.current) return
      take(event, true)
    }
    document.addEventListener('keydown', key, true)
    return () => document.removeEventListener('keydown', key, true)
  }, [player])
  return event => take(event, fullScreen)
}

// P2 gaps-6 #8's rest (review 12-05 13:28 ①): , and . step a paused video one frame back and on, in or out of full screen
// (OverlayWidget::handleKeyPress, media_view_overlay_widget.cpp:7347-7356 @42f8a36d4). A browser video does not say its
// frame rate, so a frame is tdesktop's 30 fps when the rate is not known (kFrameStepFallbackFps :210); steps pressed within
// 150 ms (kFrameStepThrottleMs :211) go as one (flushPendingFrameStep :5546-5558). By the key's place, as the other keys.
export const frameStepSeconds = 1 / 30
export const frameStepThrottleMs = 150
export function frameStepKey(event: Key & { isComposing?: boolean }, paused: boolean): -1 | 0 | 1 {
  if (!paused || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.isComposing) return 0
  return event.code === 'Period' ? 1 : event.code === 'Comma' ? -1 : 0
}
type Schedule = (run: () => void, ms: number) => unknown
type Cancel = (handle: unknown) => void
const later: Schedule = (run, ms) => setTimeout(run, ms)
const stop: Cancel = handle => clearTimeout(handle as ReturnType<typeof setTimeout>)
export class FrameStepper {
  private pending = 0
  private timer: unknown = null
  constructor(private readonly player: () => Pick<HTMLMediaElement, 'currentTime' | 'duration'> | null, private readonly schedule: Schedule = later, private readonly cancel: Cancel = stop) {}
  push(step: number): void {
    this.pending += step
    if (this.timer === null) this.flush()
  }
  private flush(): void {
    this.timer = null
    const video = this.player()
    if (!this.pending || !video) { this.pending = 0; return }
    const end = Number.isFinite(video.duration) ? video.duration : Number.POSITIVE_INFINITY
    video.currentTime = Math.min(end, Math.max(0, video.currentTime + this.pending * frameStepSeconds))
    this.pending = 0
    this.timer = this.schedule(() => this.flush(), frameStepThrottleMs)
  }
  dispose(): void { if (this.timer !== null) this.cancel(this.timer); this.timer = null; this.pending = 0 }
}

// Space held: tdesktop plays the video 2× while Space is held past 200 ms and goes back to its speed when it is let go; a
// shorter press pauses or plays, on its release (:7333-7338 · handleKeyRelease :7473-7484 · start/stopSpeedBoost
// :6888-6926, mediaviewSpeedBoostHoldDelay media_view.style:251). Enter still pauses or plays as it is pressed. Without a
// video or a sound, Space is the viewer's as before. The window left while held goes back to the speed too.
export const speedBoostHoldMs = 200
export const speedBoostRate = 2
export class SpaceHold {
  private timer: unknown = null
  private saved: number | null = null
  constructor(private readonly player: () => Pick<HTMLMediaElement, 'paused' | 'play' | 'pause' | 'playbackRate'> | null, private readonly onBoost: (on: boolean) => void = () => {}, private readonly schedule: Schedule = later, private readonly cancelTimer: Cancel = stop) {}
  press(event: { key: string; repeat?: boolean }): boolean {
    if (event.key !== ' ' || !this.player()) return false
    if (event.repeat || this.timer !== null || this.saved !== null) return true
    this.timer = this.schedule(() => this.boost(), speedBoostHoldMs)
    return true
  }
  release(event: { key: string }): boolean {
    if (event.key !== ' ') return false
    if (this.timer !== null) { this.cancelTimer(this.timer); this.timer = null; toggleViewerPlayback(this.player()); return true }
    if (this.saved !== null) { this.unboost(); return true }
    return false
  }
  cancel(): void {
    if (this.timer !== null) this.cancelTimer(this.timer)
    this.timer = null
    if (this.saved !== null) this.unboost()
  }
  private boost(): void {
    this.timer = null
    const video = this.player()
    if (!video) return
    this.saved = video.playbackRate
    video.playbackRate = speedBoostRate
    this.onBoost(true)
  }
  private unboost(): void {
    const video = this.player()
    if (video && this.saved !== null) video.playbackRate = this.saved
    this.saved = null
    this.onBoost(false)
  }
}
export function useSpaceHold(player: { current: HTMLMediaElement | null }): { boosted: boolean; press(event: { key: string; repeat?: boolean }): boolean; release(event: { key: string }): boolean } {
  const [boosted, setBoosted] = useState(false)
  const hold = useRef<SpaceHold | null>(null)
  hold.current ??= new SpaceHold(() => player.current, setBoosted)
  useEffect(() => {
    const current = hold.current
    const leave = (): void => current?.cancel()
    const own = viewerWindowOf() ?? window
    own.addEventListener('blur', leave)
    return () => { own.removeEventListener('blur', leave); current?.cancel() }
  }, [])
  return { boosted, press: event => hold.current?.press(event) ?? false, release: event => hold.current?.release(event) ?? false }
}
