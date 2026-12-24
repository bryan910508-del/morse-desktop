import { recordTapStep } from './tap-diagnostics'

// #293 (review 14:31 ⑵, reports/desktop/2026-12-14-swipe-back-and-blank-lists.md ①): a two-finger swipe back ends when the
// wheel pauses 120 ms (use-swipe.tsx) unless main is given a fling (gestureFlingStart → scroll-phase). Whether a Mac trackpad
// gives Chromium a fling or a scroll end at the fingers lifting is not known; tdesktop decides there (Qt ScrollEnd /
// ScrollMomentum, swipe_handler.cpp:381-384). Each swipe writes one line to tap-check.log on this device only: how it ended,
// its times, and the gesture inputs main was given around it — counts and milliseconds, no words.
const names: Record<string, string> = { gestureFlingStart: 'fling-start', gestureFlingCancel: 'fling-cancel', gestureScrollBegin: 'scroll-begin', gestureScrollEnd: 'scroll-end' }
const order = ['fling-start', 'fling-cancel', 'scroll-begin', 'scroll-end']
const inputs: { at: number; kind: string }[] = []

export function noteGestureInput(type: string, at = Date.now()): void {
  const kind = names[type]
  if (!kind) return
  inputs.push({ at, kind })
  if (inputs.length > 64) inputs.splice(0, inputs.length - 64)
}
// The inputs from just before the swipe's first wheel to a little after it ended (a fling may follow the last wheel).
export function gestureInputsAround(from: number, until: number): string {
  const near = inputs.filter(input => input.at >= from - 50 && input.at <= until + 250)
  return order.map(kind => `${kind}=${near.filter(input => input.kind === kind).length}`).join(' ')
}

const kinds = new Set(['back', 'reply']), reasons = new Set(['idle', 'lifted', 'momentum', 'leave', 'unmount'])
const time = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0
// What the window reports of one swipe, checked before it is written.
export function swipeDetail(value: unknown): string | null {
  if (!value || typeof value !== 'object') return null
  const { start, end, kind, reason, finished, reachedAt, lastWheelAt, wheelsAfterReach, liftedAt } = value as Record<string, unknown>
  if (!time(start) || !time(end) || end < start || end - start > 600_000 || typeof kind !== 'string' || !kinds.has(kind) || typeof reason !== 'string' || !reasons.has(reason)) return null
  if (typeof finished !== 'boolean' || (reachedAt !== null && !time(reachedAt)) || !time(lastWheelAt) || !Number.isInteger(wheelsAfterReach) || (wheelsAfterReach as number) < 0 || (liftedAt !== undefined && !time(liftedAt))) return null
  return `kind=${kind} reason=${reason} finished=${finished ? 1 : 0} start-to-end=${end - start} reach-to-end=${reachedAt === null ? '-' : end - (reachedAt as number)} ` +
    `last-wheel-to-end=${end - lastWheelAt} wheels-after-reach=${wheelsAfterReach}${liftedAt === undefined ? '' : ` lift-to-end=${Math.round(end - (liftedAt as number))}`}`
}
export function recordSwipe(value: unknown): void {
  const detail = swipeDetail(value)
  if (!detail) return
  const { start, end } = value as { start: number; end: number }
  swipedAt = end
  recordTapStep('swipe-end', `${detail} | ${gestureInputsAround(start, end)}`)
}

// What a lift saved: from the fingers leaving (the signal) to the end of the coasting that followed, after which the old way
// waited 120 ms more. Once per scroll that a swipe ended on; null for any other.
let lifted: number | null = null, swipedAt: number | null = null
export function noteScrollPhase(phase: string, at: number): string | null {
  if (phase === 'began') { lifted = null; swipedAt = null }
  else if (phase === 'ended' || phase === 'momentum') lifted ??= at
  else if (phase === 'rest' && lifted !== null && swipedAt !== null && swipedAt >= lifted && at >= lifted) {
    const detail = `coasted=${Math.round(at - lifted)} old-way=${Math.round(at - lifted) + 120}`
    lifted = null; swipedAt = null
    recordTapStep('swipe-coasted', detail); return detail
  }
  return null
}
