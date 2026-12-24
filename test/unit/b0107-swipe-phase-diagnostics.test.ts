import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// #293 (review 14:31 ⑵, reports/desktop/2026-12-14-swipe-back-and-blank-lists.md ①): the swipe back ends only when the
// wheel pauses 120 ms (use-swipe.tsx) unless main reports a fling (gestureFlingStart → scroll-phase); whether a Mac trackpad
// gives Chromium a fling at all is not known. Before changing how a swipe ends (tdesktop decides on ScrollEnd / ScrollMomentum,
// swipe_handler.cpp:381-384), the app writes on this device what it saw: the gesture inputs main was given around each swipe
// and how the swipe ended — in tap-check.log, counts and times only.
type Diagnostics = {
  noteGestureInput(type: string, at?: number): void
  gestureInputsAround(from: number, until: number): string
  swipeDetail(value: unknown): string | null
}
const load = async (): Promise<Diagnostics> => (await import('../../src/main/platform/swipe-diagnostics')) as unknown as Diagnostics

test('#293 main counts the gesture inputs a swipe was given — fling, scroll begin and end — and nothing else', async () => {
  const { noteGestureInput, gestureInputsAround } = await load()
  for (const [type, at] of [['gestureScrollBegin', 1000], ['mouseWheel', 1010], ['gestureScrollEnd', 1100], ['gestureFlingStart', 1300], ['gestureFlingCancel', 1900], ['gestureScrollBegin', 9000]] as const) noteGestureInput(type, at)
  assert.equal(gestureInputsAround(1000, 2000), 'fling-start=1 fling-cancel=1 scroll-begin=1 scroll-end=1')
  assert.equal(gestureInputsAround(5000, 6000), 'fling-start=0 fling-cancel=0 scroll-begin=0 scroll-end=0')
})

test('#293 what the window reports of a swipe is checked: how it ended, whether it went back, and its times — no other words', async () => {
  const { swipeDetail } = await load()
  assert.equal(swipeDetail({ start: 1000, end: 1900, kind: 'back', reason: 'idle', finished: true, reachedAt: 1300, lastWheelAt: 1780, wheelsAfterReach: 41 }),
    'kind=back reason=idle finished=1 start-to-end=900 reach-to-end=600 last-wheel-to-end=120 wheels-after-reach=41')
  assert.equal(swipeDetail({ start: 1000, end: 1150, kind: 'reply', reason: 'momentum', finished: false, reachedAt: null, lastWheelAt: 1140, wheelsAfterReach: 0 }),
    'kind=reply reason=momentum finished=0 start-to-end=150 reach-to-end=- last-wheel-to-end=10 wheels-after-reach=0')
  for (const odd of [null, {}, { start: 1, end: 2, kind: 'back', reason: 'x<script>', finished: true, reachedAt: null, lastWheelAt: 1, wheelsAfterReach: 0 }, { start: 5, end: 1, kind: 'back', reason: 'idle', finished: true, reachedAt: null, lastWheelAt: 1, wheelsAfterReach: 0 }])
    assert.equal(swipeDetail(odd), null)
})

test('#293 the wiring: main notes every gesture input and records each swipe the window reports; the swipe reports how it ended', () => {
  const main = readFileSync('src/main/index.ts', 'utf8')
  assert.match(main, /if \(input\.type\.startsWith\('gesture'\)\) noteGestureInput\(input\.type\)/)
  assert.match(main, /handle\('record-swipe', swipe => \{ recordSwipe\(swipe\) \}, true\)/)
  assert.match(readFileSync('src/preload/index.ts', 'utf8'), /recordSwipe: swipe => ipcRenderer\.invoke\('morse:record-swipe', swipe\)/)
  const swipe = readFileSync('src/renderer/src/history/use-swipe.tsx', 'utf8')
  for (const reason of ['idle', 'leave', 'unmount']) assert.match(swipe, new RegExp(`ended\\('${reason}'\\)`), reason)
  assert.match(swipe, /ended\(lift\.reason, lift\.at\)/, 'the fingers lifting, or a fling (#293, scroll-phases.ts)')
  assert.match(swipe, /window\.morse\.recordSwipe\(/)
})
