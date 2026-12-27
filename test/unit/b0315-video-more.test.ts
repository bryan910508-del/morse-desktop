import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as positionModule from '../../src/renderer/src/media/viewer-position'
import * as keysModule from '../../src/renderer/src/media/viewer-keys'

// P2 gaps-6 (review 12-05 13:28 ①, «정함(권장)»): three more of tdesktop's video ways in the viewer @42f8a36d4.
// #10 — a video a minute or longer opens where it was left (SaveLastPlaybackPosition, media_player_instance.cpp:56 ·
//   :127-143: whole seconds, none at the end; Storage::Account::setMediaLastPlaybackPosition, storage_account.cpp:54 ·
//   :3155-3178: 256 kept, the last one newest; read on opening, window_session_controller.cpp:3478-3486).
// #8 — , and . step one frame back and on while paused (media_view_overlay_widget.cpp:7347-7356 · :5546-5558: 30 fps when the
//   rate is not known, steps pressed within 150 ms go together), and Space held 200 ms plays at 2× until let go, a short Space
//   pausing or playing on its release (:7333-7338 · :7473-7484 · :6888-6926, media_view.style:251).
const memory = () => {
  const items = new Map<string, string>()
  return { items, getItem: (name: string) => items.get(name) ?? null, setItem: (name: string, value: string) => { items.set(name, value) }, removeItem: (name: string) => { items.delete(name) } }
}
type Timer = { run(): void; ms: number; cancelled: boolean }
const clock = () => {
  const timers: Timer[] = []
  return {
    timers,
    schedule: (run: () => void, ms: number) => { const timer = { run, ms, cancelled: false }; timers.push(timer); return timer },
    cancel: (handle: unknown) => { (handle as Timer).cancelled = true },
    fire: () => { const timer = timers.find(item => !item.cancelled); assert.ok(timer, 'a timer is waiting'); timer.cancelled = true; timer.run() },
  }
}
const player = (fields: Partial<{ paused: boolean; currentTime: number; duration: number; playbackRate: number }> = {}) => ({
  paused: true, currentTime: 10, duration: 120, playbackRate: 1, played: 0,
  play() { this.played++; this.paused = false; return Promise.resolve() }, pause() { this.paused = true }, ...fields,
})

test('VM-1 a video of a minute or more is kept where it was left, in whole seconds, per account; shorter, ended or at 0 is not', async () => {
  const mod = positionModule as unknown as Record<string, unknown>
  const read = mod.readVideoPosition as ((storage: unknown, account: string, place: string) => number) | undefined
  const write = mod.writeVideoPosition as ((storage: unknown, account: string, place: string, state: { currentTime: number; duration: number; ended: boolean }) => void) | undefined
  const forget = mod.forgetVideoPositions as ((account: string, storage: unknown) => void) | undefined
  assert.equal(typeof read, 'function', 'viewer-position.ts readVideoPosition'); assert.equal(typeof write, 'function'); assert.equal(typeof forget, 'function')
  const storage = memory()
  assert.equal(read!(storage, 'A', 'p'), 0)
  write!(storage, 'A', 'p', { currentTime: 30.6, duration: 75, ended: false }); assert.equal(read!(storage, 'A', 'p'), 30)
  assert.equal(read!(storage, 'B', 'p'), 0, 'another account has its own')
  write!(storage, 'A', 'short', { currentTime: 30, duration: 59.9, ended: false }); assert.equal(read!(storage, 'A', 'short'), 0)
  write!(storage, 'A', 'p', { currentTime: 75, duration: 75, ended: true }); assert.equal(read!(storage, 'A', 'p'), 0, 'watched to the end: from the start next time')
  write!(storage, 'A', 'p', { currentTime: 40, duration: 75, ended: false }); write!(storage, 'A', 'p', { currentTime: 0.4, duration: 75, ended: false }); assert.equal(read!(storage, 'A', 'p'), 0)
  write!(storage, 'A', 'live', { currentTime: 90, duration: Number.POSITIVE_INFINITY, ended: false }); assert.equal(read!(storage, 'A', 'live'), 0)
  write!(storage, 'B', 'p', { currentTime: 61, duration: 300, ended: false })
  forget!('A', storage); assert.equal(read!(storage, 'B', 'p'), 61, 'forgetting one account leaves the other')
  const broken = { getItem: () => { throw new Error('blocked') }, setItem: () => { throw new Error('blocked') }, removeItem: () => { throw new Error('blocked') } }
  assert.equal(read!(broken, 'A', 'p'), 0); assert.doesNotThrow(() => write!(broken, 'A', 'p', { currentTime: 61, duration: 300, ended: false })); assert.doesNotThrow(() => forget!('A', broken))
  storage.items.set([...storage.items.keys()][0]!, '{'); assert.doesNotThrow(() => read!(storage, 'B', 'p'))
})

test('VM-2 256 kept: the oldest goes first, and a place kept again is the newest', async () => {
  const mod = positionModule as unknown as Record<string, unknown>
  const read = mod.readVideoPosition as (storage: unknown, account: string, place: string) => number
  const write = mod.writeVideoPosition as (storage: unknown, account: string, place: string, state: { currentTime: number; duration: number; ended: boolean }) => void
  assert.equal(typeof write, 'function', 'viewer-position.ts writeVideoPosition')
  const storage = memory(), at = { duration: 600, ended: false }
  for (let n = 0; n < 256; n++) write(storage, 'A', `v${n}`, { ...at, currentTime: n + 1 })
  write(storage, 'A', 'v0', { ...at, currentTime: 500 })
  write(storage, 'A', 'v256', { ...at, currentTime: 9 })
  assert.equal(read(storage, 'A', 'v0'), 500, 'kept again, so not the oldest')
  assert.equal(read(storage, 'A', 'v1'), 0, 'the oldest went')
  assert.equal(read(storage, 'A', 'v256'), 9)
  assert.equal(read(storage, 'A', 'v255'), 256)
})

test('VM-3 , and . step one frame while paused, pressed together within 150 ms; never while playing or with a chord', async () => {
  const keys = keysModule as unknown as Record<string, unknown>
  const frameStepKey = keys.frameStepKey as ((event: unknown, paused: boolean) => number) | undefined
  const Stepper = keys.FrameStepper as (new (player: () => unknown, schedule: unknown, cancel: unknown) => { push(step: number): void; dispose(): void }) | undefined
  assert.equal(typeof frameStepKey, 'function', 'viewer-keys.ts frameStepKey'); assert.equal(typeof Stepper, 'function', 'viewer-keys.ts FrameStepper')
  const press = (code: string, mods = {}) => ({ code, key: code === 'Period' ? '.' : ',', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...mods })
  assert.equal(frameStepKey!(press('Period'), true), 1); assert.equal(frameStepKey!(press('Comma'), true), -1)
  assert.equal(frameStepKey!(press('Period'), false), 0, 'playing: no step')
  for (const mods of [{ metaKey: true }, { ctrlKey: true }, { altKey: true }, { shiftKey: true }, { isComposing: true }]) assert.equal(frameStepKey!(press('Period', mods), true), 0)
  const time = clock(), video = player({ currentTime: 10 })
  const stepper = new Stepper!(() => video, time.schedule, time.cancel)
  stepper.push(1); assert.ok(Math.abs(video.currentTime - (10 + 1 / 30)) < 1e-9, 'the first step at once')
  assert.equal(time.timers.filter(item => !item.cancelled).length, 1); assert.equal(time.timers[0]!.ms, 150)
  stepper.push(1); stepper.push(1); assert.ok(Math.abs(video.currentTime - (10 + 1 / 30)) < 1e-9, 'the next wait for the 150 ms')
  time.fire(); assert.ok(Math.abs(video.currentTime - (10 + 3 / 30)) < 1e-9, 'then go together')
  time.fire(); assert.ok(Math.abs(video.currentTime - (10 + 3 / 30)) < 1e-9, 'nothing left: no step')
  video.currentTime = 0.01; stepper.push(-1); assert.equal(video.currentTime, 0, 'not before the start')
  assert.equal(video.paused, true, 'a step leaves it paused'); stepper.dispose()
})

test('VM-4 Space: a short press pauses or plays on its release; held 200 ms it plays 2× until let go, then the speed it had', async () => {
  const keys = keysModule as unknown as Record<string, unknown>
  const Hold = keys.SpaceHold as (new (player: () => unknown, onBoost: (on: boolean) => void, schedule: unknown, cancel: unknown) => { press(event: unknown): boolean; release(event: unknown): boolean; cancel(): void }) | undefined
  assert.equal(typeof Hold, 'function', 'viewer-keys.ts SpaceHold')
  const time = clock(), video = player({ paused: false, playbackRate: 1.5 }), boosts: boolean[] = []
  const hold = new Hold!(() => video, on => boosts.push(on), time.schedule, time.cancel)
  assert.equal(hold.press({ key: 'Enter', repeat: false }), false, 'Enter is not held')
  assert.equal(hold.press({ key: ' ', repeat: false }), true); assert.equal(time.timers[0]!.ms, 200)
  assert.equal(video.paused, false, 'nothing on the press itself')
  assert.equal(hold.release({ key: ' ' }), true); assert.equal(video.paused, true, 'a short press pauses on release'); assert.equal(video.playbackRate, 1.5)
  hold.press({ key: ' ', repeat: false }); hold.release({ key: ' ' }); assert.equal(video.paused, false, 'and plays again')
  hold.press({ key: ' ', repeat: false }); time.fire()
  assert.equal(video.playbackRate, 2); assert.deepEqual(boosts, [true])
  assert.equal(hold.press({ key: ' ', repeat: true }), true, 'the held key repeating is taken, and changes nothing'); assert.equal(time.timers.filter(item => !item.cancelled).length, 0)
  assert.equal(hold.release({ key: ' ' }), true); assert.equal(video.playbackRate, 1.5, 'the speed it had'); assert.equal(video.paused, false, 'let go of a boost: no pause'); assert.deepEqual(boosts, [true, false])
  hold.press({ key: ' ', repeat: false }); time.fire(); hold.cancel(); assert.equal(video.playbackRate, 1.5, 'the window left while held: back to its speed')
  assert.equal(hold.release({ key: ' ' }), false, 'nothing held')
  const none = new Hold!(() => null, () => {}, time.schedule, time.cancel)
  assert.equal(none.press({ key: ' ', repeat: false }), false, 'no video: Space is the viewer\'s as before')
})

test('VM-5 both viewers keep the place, step frames, hold Space; the account leaving takes its places', () => {
  for (const file of ['src/renderer/src/media/media-viewer.tsx', 'src/renderer/src/channels/channel-media-viewer.tsx']) {
    const source = readFileSync(file, 'utf8')
    assert.match(source, /restoreVideoPosition\(/, `${file}: opens where it was left`)
    assert.match(source, /saveVideoPosition\(/, `${file}: keeps where it was left`)
    assert.match(source, /if \(viewerPlayKey\(event\)\) \{ event\.preventDefault\(\); event\.stopPropagation\(\); if \(!spaceHold\.press\(event\)\) toggleViewerPlayback\(player\.current\); return \}/, `${file}: Space held`)
    assert.match(source, /onKeyUp=\{event => \{ if \(spaceHold\.release\(event\)\)/, `${file}: Space let go`)
  }
  assert.match(readFileSync('src/renderer/src/media/viewer-keys.ts', 'utf8'), /frameStepKey\(event, /, 'useVideoKeys steps frames')
  assert.match(readFileSync('src/renderer/src/app/account-window-values.ts', 'utf8'), /forgetVideoPositions\(accountUid\)/)
})
