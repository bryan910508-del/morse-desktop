import { swipeIdleEndMs } from './swipe-gesture'

// #293: where the fingers are, for every surface a swipe can start on. On a Mac main says when a scroll begins, is let go
// and starts to coast (main/platform/scroll-phases.ts), as Qt's ScrollBegin, ScrollEnd and ScrollMomentum tell tdesktop
// (swipe_handler.cpp:373-384); elsewhere nothing is said and a pause in the wheel ends a swipe (use-swipe.tsx). One state
// for all, so a screen that opens on a swipe back does not take that swipe's coasting for one of its own.
export interface Lift { at: number; reason: 'lifted' | 'momentum' }
export class ScrollPhases {
  phase: 'none' | 'fingers' | 'coasting' = 'none'
  private lifting: (Lift & { cancel(): void }) | null = null
  private rest: ReturnType<typeof setTimeout> | null = null
  private readonly listeners = new Set<(lift: Lift) => void>()
  // frame: runs once when the page next draws. Wheel events reach the page with its frames while the signal comes straight
  // from main, so the last of the fingers' own events may still be on their way when it says they have left.
  constructor(private readonly frame: (run: () => void) => () => void) {}

  onLift(listener: (lift: Lift) => void): () => void { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  hear(phase: 'began' | 'ended' | 'momentum', at: number): void {
    if (phase === 'began') {
      this.settle()
      if (this.rest) { clearTimeout(this.rest); this.rest = null }
      this.phase = 'fingers'
    } else if (!this.lifting && this.phase !== 'coasting') {
      this.lifting = { at, reason: phase === 'momentum' ? 'momentum' : 'lifted', cancel: this.frame(() => this.settle()) }
    }
  }
  // Whether a wheel event is the last swipe's coasting, until the next one begins or the events pause.
  coasts(): boolean {
    if (this.phase !== 'coasting') return false
    this.resting(); return true
  }
  private settle(): void {
    const lift = this.lifting
    if (!lift) return
    this.lifting = null; lift.cancel()
    this.phase = 'coasting'; this.resting()
    for (const listener of [...this.listeners]) listener({ at: lift.at, reason: lift.reason })
  }
  private resting(): void {
    if (this.rest) clearTimeout(this.rest)
    this.rest = setTimeout(() => { this.rest = null; if (this.phase === 'coasting') this.phase = 'none' }, swipeIdleEndMs)
  }
}
