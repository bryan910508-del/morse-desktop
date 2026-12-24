import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { afterEach, beforeEach, mock, test } from 'node:test'
import { SwipeGesture, type SwipeKind } from '../../src/renderer/src/history/swipe-gesture'
import { noteScrollPhase, recordSwipe, swipeDetail } from '../../src/main/platform/swipe-diagnostics'
import { ScrollPhases } from '../../src/renderer/src/history/scroll-phases'

// #293 (review 12-21 04:3x): a swipe is over when the fingers leave the trackpad, as tdesktop's (swipe_handler.cpp:373-384),
// not 120 ms after the last of the events that go on coasting. A Mac says so (NSEvent phase · momentumPhase, native/morse-scroll).
const read = (path: string): string => readFileSync(path, 'utf8')
beforeEach(() => mock.timers.enable({ apis: ['setTimeout', 'Date'] })); afterEach(() => mock.timers.reset())

// One surface as use-swipe.tsx wires it, driven by the wheel events and the signals of a hand.
function surface(phases: ScrollPhases) {
  const done: { kind: SwipeKind; at: number }[] = []
  const gesture = new SwipeGesture({ resolve: direction => direction === 'right-to-left' ? 'back' : 'reply', frame: () => {}, finish: kind => done.push({ kind, at: Date.now() }) })
  let idle: ReturnType<typeof setTimeout> | null = null
  phases.onLift(() => gesture.end())
  return { done, gesture, wheel(deltaX: number): void {
    if (idle) clearTimeout(idle)
    idle = setTimeout(() => { if (phases.phase !== 'fingers') gesture.end() }, 120)
    if (!phases.coasts()) gesture.wheel(deltaX, 0)
  } }
}
const frame = (run: () => void): (() => void) => { const timer = setTimeout(run, 16); return () => clearTimeout(timer) }
const flick = (hand: { wheel(x: number): void }): void => { for (let i = 0; i < 10; i++) { hand.wheel(-12); mock.timers.tick(16) } }

test('#293 a flick goes back within a frame of the fingers lifting, whatever goes on coasting', () => {
  const phases = new ScrollPhases(frame), hand = surface(phases)
  phases.hear('began', Date.now()); flick(hand)
  const lift = Date.now(); phases.hear('ended', lift); phases.hear('momentum', lift)
  for (let i = 0; i < 40; i++) { hand.wheel(-8); mock.timers.tick(16) }
  assert.deepEqual(hand.done.map(one => one.kind), ['back'], 'once'); assert.ok(hand.done[0]!.at - lift <= 16, `${hand.done[0]!.at - lift} ms`)
  mock.timers.tick(500); assert.equal(hand.done.length, 1, 'nor again once the coasting stops')
})

test('#293 the last finger events, which reach the page a frame after the signal, still count', () => {
  const phases = new ScrollPhases(frame), hand = surface(phases)
  phases.hear('began', 0); for (let i = 0; i < 7; i++) hand.wheel(-12)
  assert.equal(hand.done.length, 0); phases.hear('ended', 0); hand.wheel(-12); hand.wheel(-12); mock.timers.tick(16)
  assert.equal(hand.done.length, 1)
})

test('#293 fingers that rest are still swiping: no 120 ms end until they lift, and then at once, with no coasting', () => {
  const phases = new ScrollPhases(frame), hand = surface(phases)
  phases.hear('began', 0); flick(hand); mock.timers.tick(900); assert.equal(hand.done.length, 0); assert.ok(hand.gesture.active)
  for (let i = 0; i < 9; i++) hand.wheel(12)  // taken back
  mock.timers.tick(900); phases.hear('ended', Date.now()); mock.timers.tick(16)
  assert.equal(hand.done.length, 0, 'a swipe taken back goes nowhere'); assert.equal(hand.gesture.active, false)
  phases.hear('began', Date.now()); flick(hand); mock.timers.tick(400); phases.hear('ended', Date.now()); mock.timers.tick(16); assert.equal(hand.done.length, 1)
})

test('#293 the next swipe is heard while the last one still coasts; a screen that opens meanwhile does not take the coasting as one', () => {
  const phases = new ScrollPhases(frame), hand = surface(phases)
  phases.hear('began', 0); flick(hand); phases.hear('ended', 0); mock.timers.tick(16)
  const opened = surface(phases); for (let i = 0; i < 20; i++) { opened.wheel(-9); mock.timers.tick(16) }
  mock.timers.tick(200); assert.equal(opened.done.length, 0, 'the coasting of the swipe that opened it')
  phases.hear('began', 0); flick(hand); phases.hear('ended', 0); phases.hear('momentum', 0); hand.wheel(-9); mock.timers.tick(20); hand.wheel(-9)
  phases.hear('began', 0); flick(hand); phases.hear('ended', 0); mock.timers.tick(16); assert.equal(hand.done.length, 3, 'each of three')
})

test('#293 with no signals (Windows, an old mouse) the 120 ms pause ends it as before', () => {
  const phases = new ScrollPhases(frame), hand = surface(phases)
  flick(hand); assert.equal(hand.done.length, 0); mock.timers.tick(120); assert.equal(hand.done.length, 1)
})

test('#293 the wiring: main listens on a Mac, the page acts on the lift, and the fling only where there are no signals', () => {
  const main = read('src/main/index.ts')
  assert.match(main, /startScrollPhases\(\(phase, at\) => \{ noteScrollPhase\(phase, at\); if \(phase !== 'rest'\) emit\(\{ type: 'scroll-phase', phase, at \}\) \}\)/)
  assert.match(main, /if \(input\.type === 'gestureFlingStart' && !scrollPhasesHeard\(\)\) emit\(/)
  const swipe = read('src/renderer/src/history/use-swipe.tsx')
  assert.match(swipe, /if \(scrollPhases\.phase !== 'fingers'\) ended\('idle'\)/); assert.match(swipe, /scrollPhases\.onLift\(lift => ended\(lift\.reason, lift\.at\)\)/)
  assert.match(swipe, /if \(scrollPhases\.coasts\(\)\) return/); assert.match(swipe, /desktop\.on\(event => \{ if \(event\.type === 'scroll-phase'\) scrollPhases\.hear\(event\.phase, event\.at\) \}\)/)
})

test('#293 the native part: this app\'s own scroll events only, every one handed on, on a Mac alone, for both kinds of Mac', () => {
  const native = read('native/morse-scroll/binding.mm')
  assert.match(native, /addLocalMonitorForEventsMatchingMask:NSEventMaskScrollWheel/); assert.doesNotMatch(native, /addGlobalMonitor|CGEventTap|CGEventPost/)
  assert.match(native, /\n {4}return event;\n/)
  const compile = read('scripts/compile-scroll.cjs'), scripts = JSON.parse(read('package.json')) as { scripts: Record<string, string> }
  assert.match(compile, /if \(process\.platform !== 'darwin'\) process\.exit\(0\)/); assert.match(compile, /'-arch', 'arm64', '-arch', 'x86_64'/); assert.match(compile, /-mmacosx-version-min=13\.0/)
  assert.match(scripts.scripts.build!, /node scripts\/compile-scroll\.cjs/)
  assert.match(read('electron-builder.release.cjs'), /x64ArchFiles: 'Contents\/Resources\/app\.asar\.unpacked\/\{resources\/native\/\*/)
  assert.ok(existsSync('src/main/platform/scroll-phases.ts')); assert.match(read('src/main/platform/scroll-phases.ts'), /if \(process\.platform !== 'darwin'\) return/)
})

test('#293 the log says how long after the lift the swipe was over, and how long the old way would have waited', () => {
  assert.equal(swipeDetail({ start: 1000, end: 1512, kind: 'back', reason: 'lifted', finished: true, reachedAt: 1300, lastWheelAt: 1495, wheelsAfterReach: 4, liftedAt: 1500 }),
    'kind=back reason=lifted finished=1 start-to-end=512 reach-to-end=212 last-wheel-to-end=17 wheels-after-reach=4 lift-to-end=12')
  assert.equal(swipeDetail({ start: 1000, end: 1512, kind: 'back', reason: 'lifted', finished: true, reachedAt: 1300, lastWheelAt: 1495, wheelsAfterReach: 4, liftedAt: 'x' }), null)
  noteScrollPhase('began', 1000); noteScrollPhase('ended', 1500); noteScrollPhase('momentum', 1501)
  recordSwipe({ start: 1000, end: 1512, kind: 'back', reason: 'lifted', finished: true, reachedAt: 1300, lastWheelAt: 1495, wheelsAfterReach: 4, liftedAt: 1500 })
  assert.equal(noteScrollPhase('rest', 2300), 'coasted=800 old-way=920'); assert.equal(noteScrollPhase('rest', 2400), null, 'once')
  noteScrollPhase('began', 5000); noteScrollPhase('ended', 5500); assert.equal(noteScrollPhase('rest', 5900), null, 'a scroll with no swipe')
})
