import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import * as idle from '../../src/renderer/src/media/viewer-idle'

// #956 (the user, 12-25 16:06: «상단바와 플레이 표시들이 하나로 합쳐져야 보는사람이 다른것에 방해 안받고 영상 볼 수있다»;
// contracts/956-video-controls-together.md 1 · 2 · 8): the viewer's bar and the video's own controls come and go as one.
const read = (path: string): string => readFileSync(`src/renderer/src/${path}`, 'utf8')
const mod = idle as unknown as Record<string, unknown>
type Film = { paused: boolean; ended: boolean; readyState: number }
const playing: Film = { paused: false, ended: false, readyState: 4 }

test('VC-1 a playing video rests after 3 s, a picture after 1.1 s; paused, ended, still coming, or no picture at all: it stays', () => {
  const after = mod.restAfter as ((look: string, film: Film | null) => number | null) | undefined
  assert.equal(typeof after, 'function', 'media/viewer-idle.ts restAfter')
  assert.equal(after!('picture', null), 1100)
  assert.equal(after!('film', playing), 3000)
  assert.equal(after!('film', { ...playing, paused: true }), null)
  assert.equal(after!('film', { ...playing, ended: true }), null)
  assert.equal(after!('film', { ...playing, readyState: 2 }), null, 'waiting for more of it')
  assert.equal(after!('film', null), null, 'not here yet')
  assert.equal(after!('other', null), null, 'a song, a file or an error')
})

test('VC-2 what happens to the video brings both back or lets both go: a pause, its end, playing again', t => {
  const watch = mod.watchControlsRest as ((root: unknown, look: string, film: () => Film | null, set: (resting: boolean) => void) => () => void) | undefined
  assert.equal(typeof watch, 'function', 'media/viewer-idle.ts watchControlsRest')
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let menu = false, over = false, resting = false
  const root = Object.assign(new EventTarget(), { ownerDocument: { querySelector: () => menu ? {} : null }, querySelector: () => over ? {} : null })
  const film = { ...playing }, fire = (name: string): void => { root.dispatchEvent(new Event(name)) }
  const stop = watch!(root, 'film', () => film, value => { resting = value })
  t.mock.timers.tick(2900); assert.equal(resting, false)
  t.mock.timers.tick(200); assert.equal(resting, true, 'three seconds untouched')
  film.paused = true; fire('pause'); assert.equal(resting, false, 'paused: all of it is back')
  t.mock.timers.tick(20_000); assert.equal(resting, false, '…and stays')
  film.paused = false; fire('play'); t.mock.timers.tick(2900); assert.equal(resting, false, 'three seconds again from the press')
  t.mock.timers.tick(200); assert.equal(resting, true)
  fire('mousemove'); assert.equal(resting, false)
  menu = true; t.mock.timers.tick(9000); assert.equal(resting, false, 'a menu is open')
  menu = false; over = true; t.mock.timers.tick(9000); assert.equal(resting, false, 'the mouse is on the words')
  over = false; t.mock.timers.tick(3100); assert.equal(resting, true)
  fire('playing'); assert.equal(resting, true, 'a film that begins again by itself shows nothing')
  fire('mousemove'); film.readyState = 2; t.mock.timers.tick(9000); assert.equal(resting, false, 'waiting for more of it')
  film.readyState = 4; fire('playing'); t.mock.timers.tick(3100); assert.equal(resting, true)
  film.ended = true; fire('ended'); assert.equal(resting, false)
  stop(); film.ended = false; fire('play'); t.mock.timers.tick(9000); assert.equal(resting, false, 'closed')
})

test('VC-3 a short film going round does not keep them up: it plays again by itself', t => {
  const watch = mod.watchControlsRest as (root: unknown, look: string, film: () => Film | null, set: (resting: boolean) => void) => () => void
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let resting = false
  const root = Object.assign(new EventTarget(), { ownerDocument: { querySelector: () => null }, querySelector: () => null })
  const stop = watch(root, 'film', () => playing, value => { resting = value })
  for (let turn = 0; turn < 4; turn++) { t.mock.timers.tick(1000); root.dispatchEvent(new Event('playing')) }
  assert.equal(resting, true); stop()
})

test('VC-4 Chromium\'s bar in the video follows the viewer\'s value, not its own clock; the words go with a video too', () => {
  const css = read('styles/info.css')
  assert.match(read('media/viewer-idle.ts'), /if \(look !== 'film' \|\| resting\) return\n[^\n]*film\.current\?\.dispatchEvent\(new PointerEvent\('pointermove', \{ pointerType: 'mouse' \}\)\)[^\n]*\n\s*keep\(\)\n\s*const timer = setInterval\(keep, 1000\)/, 'up with the bar: Chromium is told of a move')
  assert.match(css, /\.media-viewer\.resting video::-webkit-media-controls-panel \{ opacity: 0 !important \}/)
  assert.match(css, /\.media-viewer\.resting:has\(\.media-viewer-stage > video\) \.media-viewer-caption \{ opacity: 0 \}/)
  for (const file of ['media/media-viewer.tsx', 'channels/channel-media-viewer.tsx'])
    assert.match(read(file), /const resting = useControlsRest\(root, [^\n]*\? 'film' : [^\n]*'picture', player\)/, file)
})

test('VC-5 the video\'s own «⋮» (the speed) keeps them up while it may be open: the mouse on it or its lists, once something in the video was pressed', t => {
  const watch = mod.watchControlsRest as (root: unknown, look: string, film: () => unknown, set: (resting: boolean) => void) => () => void
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let resting = false
  const page: { querySelector: () => null; activeElement: unknown } = { querySelector: () => null, activeElement: null }
  const root = Object.assign(new EventTarget(), { ownerDocument: page, querySelector: () => null })
  const film = { ...playing, getBoundingClientRect: () => ({ left: 0, top: 0, right: 1000, bottom: 600 }) }
  const move = (x: number, y: number): void => { root.dispatchEvent(Object.assign(new Event('mousemove'), { clientX: x, clientY: y })) }
  const stop = watch(root, 'film', () => film, value => { resting = value }), rests = (): boolean => { t.mock.timers.tick(9000); return resting }
  move(976, 552); assert.equal(rests(), true, 'only over it: nothing was pressed')
  page.activeElement = film
  move(500, 300); assert.equal(rests(), true, 'on the picture')
  move(900, 552); assert.equal(rests(), true, 'on the sound button')
  move(976, 590); assert.equal(rests(), true, 'at the end of the time line')
  move(976, 552); assert.equal(rests(), false, '«⋮»')
  move(850, 552); assert.equal(rests(), false, '«재생 속도» in it')
  move(850, 340); assert.equal(rests(), false, 'its list of speeds')
  root.dispatchEvent(new Event('ratechange')); assert.equal(rests(), true, 'a speed chosen: it is closed')
  move(976, 552); assert.equal(rests(), false); move(500, 300); assert.equal(rests(), true, 'away from it')
  stop()
})
