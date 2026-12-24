import { useEffect, useSyncExternalStore } from 'react'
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
