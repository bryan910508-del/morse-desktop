import { useEffect, useRef, useSyncExternalStore, type RefObject } from 'react'
import { ArrowLeft, Reply } from 'lucide-react'
import { desktop } from '../app/store'
import { ScrollPhases } from './scroll-phases'
import { SwipeGesture, swipeIdleEndMs, type SwipeDirection, type SwipeFrame, type SwipeKind } from './swipe-gesture'
import type { SwipeReport } from '../../../shared/model'

// B58: two-finger horizontal swipes on one surface (the chat, or the side panel), the way the pointer's position
// decides in Telegram — the wheel events go to what is under it. swipe-gesture.ts is the reading; this wires it to the
// DOM and draws it.
export interface SwipePlace { x: number; y: number }
export interface SwipeOptions {
  enabled: () => boolean
  resolve(direction: SwipeDirection, place: SwipePlace): SwipeKind | null
  finish(kind: SwipeKind): void
  // The reply's message row, to slide its bubble (Telegram moves the message, history_view_message.cpp:1723-1726).
  row?: () => HTMLElement | null
}

// Whether something under the pointer scrolls sideways itself (Telegram canConsumeHorizontalScroll): a sticker or
// album strip keeps its own swipe.
export function scrollsSideways(target: Element | null, stop: Element, direction: SwipeDirection): boolean {
  for (let node = target; node && node !== stop; node = node.parentElement) {
    const style = getComputedStyle(node)
    if (!/(auto|scroll)/.test(style.overflowX) || node.scrollWidth <= node.clientWidth) continue
    // Fingers right scroll it back towards its start, fingers left on towards its end.
    if (direction === 'right-to-left' ? node.scrollLeft > 0 : node.scrollLeft + node.clientWidth < node.scrollWidth - 1) return true
  }
  return false
}
// A layer, a menu or the emoji panel open: no swipe (as Telegram's panels above the chat take the events).
const overlaid = (): boolean => Boolean(document.querySelector('.layer, .popup-menu, .entity-panel'))

function store() {
  let value: SwipeFrame | null = null
  const listeners = new Set<() => void>()
  return {
    set(next: SwipeFrame | null): void { value = next; for (const listener of listeners) listener() },
    use: (): SwipeFrame | null => useSyncExternalStore(listener => { listeners.add(listener); return () => { listeners.delete(listener) } }, () => value)
  }
}

// #293: the scroll's phases, one state for every surface. The page's next frame, or 50 ms where it draws none.
const scrollPhases = new ScrollPhases(run => {
  const frame = requestAnimationFrame(run), timer = setTimeout(run, 50)
  return () => { cancelAnimationFrame(frame); clearTimeout(timer) }
})
desktop.on(event => { if (event.type === 'scroll-phase') scrollPhases.hear(event.phase, event.at) })

export function useSwipe(target: RefObject<HTMLElement | null>, options: SwipeOptions) {
  const optionsRef = useRef(options); optionsRef.current = options
  const frames = useRef(store()).current
  // #293: the swipe being traced (from its first frame) and the one whose end is being decided — written to the device's
  // tap-check.log by main with the gesture inputs it was given (swipe-diagnostics.ts).
  type Trace = Omit<SwipeReport, 'end' | 'reason'>
  const state = useRef<{ gesture: SwipeGesture; idle: ReturnType<typeof setTimeout> | null; row: HTMLElement | null; trace: Trace | null; ending: Trace | null } | null>(null)
  if (!state.current) {
    const slide = (frame: SwipeFrame | null): void => {
      const s = state.current!
      if (frame?.kind === 'reply' && !s.row) s.row = optionsRef.current.row?.() ?? null
      const bubble = s.row?.querySelector<HTMLElement>('.bubble')
      if (bubble) {
        bubble.style.transition = frame ? 'none' : 'transform 150ms ease-out'
        bubble.style.transform = frame?.kind === 'reply' ? `translateX(${frame.translation}px)` : ''
      }
      if (!frame) s.row = null
    }
    state.current = { idle: null, row: null, trace: null, ending: null, gesture: new SwipeGesture({
      resolve: direction => {
        const place = lastPlace.current
        const element = target.current
        if (!element || overlaid() || scrollsSideways(document.elementFromPoint(place.x, place.y), element, direction)) return null
        return optionsRef.current.resolve(direction, place)
      },
      frame: frame => {
        const s = state.current!
        if (frame) {
          const now = Date.now()
          s.trace ??= { start: now, kind: frame.kind, finished: false, reachedAt: null, lastWheelAt: now, wheelsAfterReach: 0 }
          if (frame.reached && s.trace.reachedAt === null) s.trace.reachedAt = now
        }
        slide(frame); frames.set(frame)
      },
      finish: kind => { const s = state.current!, trace = s.ending ?? s.trace; if (trace) trace.finished = true; optionsRef.current.finish(kind) }
    }, () => desktop.value?.swipeBack !== false) }
  }
  const lastPlace = useRef<SwipePlace>({ x: 0, y: 0 })
  // The fingers lifting ends the swipe, and the wheel events coasting after it are not a new one (Telegram's ScrollEnd and
  // ScrollMomentum) — told on a Mac (#293), or a fling where Chromium reports one. Where nothing tells, a pause in the wheel
  // ends it; on a Mac fingers that rest are still swiping.
  // The swipe ends (a wheel pause, a fling, the pointer leaving, the surface going): the trace taken before the end is
  // decided, so a «finish» that closes the chat is counted on it, then written once (#293).
  const ended = (reason: SwipeReport['reason'], liftedAt?: number): void => {
    const s = state.current!, trace = s.trace
    s.trace = null; s.ending = trace
    s.gesture.end()
    s.ending = null
    if (trace) void window.morse.recordSwipe({ ...trace, end: Date.now(), reason, ...(liftedAt === undefined ? {} : { liftedAt }) }).catch(() => {})
  }
  useEffect(() => {
    const element = target.current
    if (!element) return
    const s = state.current!
    const wheel = (event: WheelEvent): void => {
      // A mouse wheel (lines or pages), shift with a wheel, or a pinch is never a swipe.
      // Nor is one something under the pointer took: a post's pictures turn first (#639, feed-pages.tsx).
      if (event.defaultPrevented && !s.gesture.active) return
      if (event.deltaMode !== 0 || event.shiftKey || event.ctrlKey || !optionsRef.current.enabled()) return
      if (s.idle) clearTimeout(s.idle)
      s.idle = setTimeout(() => { s.idle = null; if (scrollPhases.phase !== 'fingers') ended('idle') }, swipeIdleEndMs)
      if (s.trace) { s.trace.lastWheelAt = Date.now(); if (s.trace.reachedAt !== null) s.trace.wheelsAfterReach++ }
      if (scrollPhases.coasts()) return
      if (!s.gesture.active) lastPlace.current = { x: event.clientX, y: event.clientY }
      if (s.gesture.wheel(event.deltaX, event.deltaY)) event.preventDefault()
    }
    const leave = (): void => { if (s.gesture.active) ended('leave') }
    element.addEventListener('wheel', wheel, { passive: false })
    element.addEventListener('pointerleave', leave)
    const unheard = scrollPhases.onLift(lift => ended(lift.reason, lift.at))
    return () => {
      element.removeEventListener('wheel', wheel); element.removeEventListener('pointerleave', leave)
      unheard()
      if (s.idle) clearTimeout(s.idle)
      ended('unmount')
    }
  }, [target])
  return frames.use
}

// #639 (the user, 12-24: «채널에서는 손동작으로 뒤로가기 안된다»): a surface whose one swipe is fingers right, a step back or closed, as the side
// panel's (info_content_widget.cpp:596-614) and a chat with nothing to reply to.
export function useSwipeBack(target: RefObject<HTMLElement | null>, back: () => void) {
  return useSwipe(target, { enabled: () => true, resolve: direction => direction === 'right-to-left' ? 'back' : null, finish: back })
}

// B284: the swipe is drawn by components that read its frames themselves, so a wheel event draws the plate or the icon
// again — not the chat or the panel they sit in. Read in the chat's own body, every wheel event (60–120 a second) drew
// the whole history again, virtualizer and all; tdesktop moves only the plate (swipe_handler.cpp:513-533).
export type SwipeFrames = () => SwipeFrame | null
export function SwipeBack({ frames }: { frames: SwipeFrames }) { return <SwipeBackPlate frame={frames()} /> }
export function SwipeReply({ frames, row, host }: { frames: SwipeFrames; row: () => HTMLElement | null; host: () => HTMLElement | null }) {
  const frame = frames()
  return <SwipeReplyIcon frame={frame} row={frame ? row() : null} host={frame ? host() : null} />
}
// The swipe back: a round plate with an arrow coming in from the left edge (SetupSwipeBack, swipe_handler.cpp:395-534),
// the chat's service colours, fading in with the ratio and bouncing once it is reached.
export function SwipeBackPlate({ frame }: { frame: SwipeFrame | null }) {
  if (!frame || frame.kind !== 'back') return null
  const ratio = Math.min(frame.ratio, 1), size = 150
  const left = -size * 0.8 + (size * 0.5 - size + size * 0.8) * ratio
  return <div className={`swipe-back${frame.reached ? ' reached' : ''}`} style={{ left, opacity: ratio }} aria-hidden="true"><span><ArrowLeft size={30} strokeWidth={2.6} /></span></div>
}
// The reply: an arrow in a circle beside the sliding bubble, its ring filling with the ratio (history_view_message.cpp:2236-2310).
export function SwipeReplyIcon({ frame, row, host }: { frame: SwipeFrame | null; row: HTMLElement | null; host: HTMLElement | null }) {
  if (!frame || frame.kind !== 'reply' || !row || !host) return null
  const ratio = Math.min(frame.ratio, 1), size = 36
  const box = row.getBoundingClientRect(), base = host.getBoundingClientRect()
  const bubble = row.querySelector('.bubble')?.getBoundingClientRect()
  const own = row.classList.contains('own')
  const outer = 80 + (own || !bubble ? box.right - base.left : bubble.right - base.left - frame.translation)
  const shift = Math.min(size * 1.5 * frame.ratio, -frame.translation) + 80 * ratio * (own ? 1 : 0.7)
  const circumference = Math.PI * (size - 4)
  return <div className={`swipe-reply${frame.reached ? ' reached' : ''}`} aria-hidden="true"
    style={{ left: outer - shift, top: (bubble ?? box).top - base.top + ((bubble ?? box).height - size) / 2, opacity: ratio }}>
    <svg className="swipe-ring" width={size} height={size}><circle cx={size / 2} cy={size / 2} r={(size - 4) / 2} strokeDasharray={`${circumference * ratio} ${circumference}`} /></svg>
    <Reply size={18} />
  </div>
}
