import { useEffect, useState } from 'react'

// P2 gaps-11 #10 (OverlayWidget::activateControls · hideControls, media_view_overlay_widget.cpp:3184-3218 @42f8a36d4;
// media_view.style:279 mediaviewWaitHide 1100): the viewer's bar and arrows rest once the mouse has been still 1.1 s, come back
// with any move, press or key, and stay while a menu is open or a button is held.
// #956 (the user, 12-25; contracts/956-video-controls-together.md): with a video the bar, the video's own controls and the words are
// one — they rest together after 3 s untouched while it plays, and stay while it is paused, over, still coming or refused.
export const controlsRestMs = 1100
export const filmRestMs = 3000
export type ViewerLook = 'picture' | 'film' | 'other'
type Film = Pick<HTMLMediaElement, 'paused' | 'ended' | 'readyState'> & Partial<Pick<HTMLMediaElement, 'getBoundingClientRect'>>
export function controlsMayRest(state: { menuOpen: boolean; pressed: boolean }): boolean { return !state.menuOpen && !state.pressed }
// How long untouched, or null: they stay. HAVE_FUTURE_DATA (3): it is going on, not waiting for more of itself.
export function restAfter(look: ViewerLook, film: Film | null): number | null {
  if (look === 'picture') return controlsRestMs
  return look === 'film' && film && !film.paused && !film.ended && film.readyState >= 3 ? filmRestMs : null
}
// Chromium says nothing of its own «⋮» (the speed) in the video, nor of a press on it: only the mouse's moves come out, and that something in
// the video was pressed (the focus is the video's). On the button — the last of the row above the time line — and from there on its lists over
// the lower right, the mouse keeps all of it up; away from them, or a speed chosen, it no longer does.
export function onFilmMenu(before: boolean, film: Film | null, at: { clientX: number; clientY: number }): boolean {
  const box = film?.getBoundingClientRect?.()
  if (!box) return false
  const right = box.right - at.clientX, bottom = box.bottom - at.clientY
  return before ? right >= 0 && right <= 210 && bottom >= 0 && bottom <= 300 : right >= 0 && right <= 48 && bottom >= 24 && bottom <= 72
}
export function watchControlsRest(element: HTMLElement, look: ViewerLook, film: () => Film | null, set: (resting: boolean) => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined, pressed = false, filmMenu = false
  const wait = (): void => {
    clearTimeout(timer); timer = undefined
    const after = restAfter(look, film())
    if (after === null) return
    timer = setTimeout(() => {
      timer = undefined
      if (restAfter(look, film()) === null) return
      if (controlsMayRest({ menuOpen: (filmMenu && element.ownerDocument.activeElement === film()) || Boolean(element.ownerDocument.querySelector('.popup-menu')), pressed })
        && !(look === 'film' && element.querySelector('.media-viewer-caption:hover'))) set(true)
      else wait()
    }, after)
  }
  const wake = (): void => { set(false); wait() }
  const down = (): void => { pressed = true; wake() }
  const move = (event: Event): void => { filmMenu = look === 'film' && onFilmMenu(filmMenu, film(), event as MouseEvent); wake() }
  const chosen = (): void => { filmMenu = false; wake() }
  const up = (): void => { pressed = false; wake() }
  // It goes on after waiting for more of itself, or round again (a channel's video): nothing is shown for it, and a wait begun goes on.
  const goesOn = (): void => { if (timer === undefined) wait() }
  const events: Array<[string, (event: Event) => void]> = [['mousemove', move], ['wheel', wake], ['keydown', wake], ['mousedown', down], ['mouseup', up],
    ['play', wake], ['pause', wake], ['ended', wake], ['ratechange', chosen], ['playing', goesOn]]
  // A video's own events do not rise: they are taken on the way down.
  for (const [name, listener] of events) element.addEventListener(name, listener, { capture: true })
  wait()
  return () => { clearTimeout(timer); for (const [name, listener] of events) element.removeEventListener(name, listener, { capture: true }) }
}
export function useControlsRest(root: { current: HTMLElement | null }, look: ViewerLook, film: { current: HTMLMediaElement | null }): boolean {
  const [resting, setResting] = useState(false)
  useEffect(() => {
    const element = root.current
    setResting(false)
    return element ? watchControlsRest(element, look, () => film.current, setResting) : undefined
  }, [root, look, film])
  // Chromium puts the video's own controls away by its own clock (3 s without the mouse on the video itself): while the bar is up it is told
  // of a move each second, so they are up with it — the mouse on the bar, a menu open. At rest the style sheet puts them away at once.
  useEffect(() => {
    if (look !== 'film' || resting) return
    const keep = (): void => { film.current?.dispatchEvent(new PointerEvent('pointermove', { pointerType: 'mouse' })) }
    keep()
    const timer = setInterval(keep, 1000)
    return () => clearInterval(timer)
  }, [look, film, resting])
  return resting
}
