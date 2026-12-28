import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mock, test } from 'node:test'
import type { ReadCredentials } from '../../src/main/network/firestore-rpc'
import { ChannelFilms } from '../../src/main/media/channel-films'
import type { AheadVideo } from '../../src/main/media/videos-ahead'
import { FilmChooser, filmRestMs, filmSeen, FilmScreen, FilmTimes, type FilmPlace } from '../../src/renderer/src/channels/film-chooser'

// #453 (the user 12-26 «채널 풀 화면 아니더라도 동영상 게시물은 자동 재생되게해줘», contracts/987-channel-post-viewer.md §4): of the films of a channel list the
// one seen most plays where it stands, once the list rests; one at a time, silent and over again; none under a picture opened over it.
const at = (part: string): string => readFileSync(`src/renderer/src/${part}`, 'utf8')
function list() {
  mock.timers.enable({ apis: ['setTimeout'] })
  const chooser = new FilmChooser(), told: string[] = [], home = new FilmScreen()
  const place = (name: string, seen = 0, screen = home): FilmPlace & { leave(): void } => {
    const value = { screen, seen, turn: (on: boolean) => { told.push(`${name} ${on ? 'plays' : 'stops'}`) }, leave: () => {} }
    value.leave = chooser.add(value)
    return value
  }
  return { chooser, place, told, home, rest: (ms = filmRestMs) => { mock.timers.tick(ms); return told.splice(0) }, end: () => mock.timers.reset() }
}

test('#453-1: the one seen most, over half of it, begins when the list has rested; under half it stops at once', () => {
  const { chooser, place, rest, told, end } = list()
  try {
    const a = place('a'), b = place('b')
    chooser.saw(a, .4); chooser.saw(b, .5); assert.deepEqual(rest(), [], 'half is not over half')
    chooser.saw(a, .7); chooser.saw(b, .6); assert.deepEqual(rest(filmRestMs - 1), [], 'not before it rests'); assert.deepEqual(rest(1), ['a plays'])
    // Another is seen as much, or a little less: what plays goes on.
    chooser.saw(b, .7); assert.deepEqual(rest(), [])
    chooser.saw(b, .9); assert.deepEqual(rest(), ['a stops', 'b plays'], 'never two at once')
    chooser.saw(a, .9); assert.deepEqual(rest(), [], 'nor for the first of two seen as much'); chooser.saw(a, .7); rest()
    chooser.saw(b, .5); assert.deepEqual(told.splice(0), ['b stops'], 'at once, not when the list rests'); assert.deepEqual(rest(), ['a plays'])
  } finally { end() }
})

test('#453-2: a list going by starts nothing, however much of a film is seen on the way', () => {
  const { chooser, place, rest, end } = list()
  try {
    const a = place('a'), b = place('b')
    for (let step = 0; step < 20; step++) { chooser.moved(a.screen); chooser.saw(step % 2 ? a : b, 1); chooser.saw(step % 2 ? b : a, 0); assert.deepEqual(rest(100), []) }
    assert.deepEqual(rest(), ['a plays'])
    // All of it stays in sight while the list still moves: it plays on.
    for (let step = 0; step < 5; step++) { chooser.moved(a.screen); assert.deepEqual(rest(100), []) }
  } finally { end() }
})

test('#453-3: gone from the list, or the list held, it stops and the next one takes its place', () => {
  const { chooser, place, rest, told, end } = list()
  try {
    const a = place('a'), b = place('b'); chooser.saw(a, 1); chooser.saw(b, .8); assert.deepEqual(rest(), ['a plays'])
    a.leave(); assert.deepEqual(told.splice(0), ['a stops']); assert.deepEqual(rest(), ['b plays'])
    a.leave(); b.leave(); assert.deepEqual(told.splice(0), ['b stops']); assert.deepEqual(rest(), [])
  } finally { end() }
})

test('#453-4: two lists beside each other: the one opened or touched last goes first, and still only one film plays', () => {
  const { chooser, place, rest, home, end } = list()
  try {
    const a = place('a'); chooser.saw(a, 1); assert.deepEqual(rest(), ['a plays'])
    const channel = new FilmScreen(), b = place('b', 0, channel); chooser.saw(b, .8); assert.deepEqual(rest(), ['a stops', 'b plays'], 'the channel just opened')
    chooser.moved(home); assert.deepEqual(rest(), ['b stops', 'a plays'])
    chooser.saw(a, .2); assert.deepEqual(rest(), ['a stops', 'b plays'], 'none to see in it: the other list\'s')
  } finally { end() }
})

test('#453-5: how much is seen is of what the window could show of it', () => {
  const seen = (height: number, shown: number, window = 800, width = 400) => filmSeen({ boundingClientRect: { width: 400, height }, intersectionRect: { width, height: shown }, rootBounds: { height: window } } as never)
  assert.equal(seen(400, 400), 1); assert.equal(seen(400, 100), .25); assert.equal(seen(1600, 800), 1, 'taller than the window'); assert.equal(seen(400, 400, 800, 100), .25); assert.equal(seen(0, 0), 0)
})

const mb = 1024 * 1024
function films(sizes: Record<string, number>) {
  const kept = new Map<string, Buffer>(), moved: (string | null)[] = [], asked: string[] = [], videos = new Map(Object.entries(sizes).map(([path, size]) => {
    const bytes = Buffer.alloc(size, 7); bytes.writeUInt32BE(32, 0); bytes.write('ftypisom', 4, 'latin1'); return [path, bytes]
  }))
  const cache = { has: async (path: string) => kept.has(path), read: async (path: string) => kept.has(path) ? Buffer.from(kept.get(path)!) : null, write: (path: string, bytes: Buffer) => { kept.set(path, Buffer.from(bytes)) }, delete: () => {} }
  const value = new ChannelFilms({ signal: new AbortController().signal } as unknown as ReadCredentials, cache as never, path => { moved.push(path) })
  const find = (path: string) => (): AheadVideo | null => videos.has(path) ? { path, range: async (start, end) => {
    asked.push(`${path} ${start}`); const bytes = videos.get(path)!
    return { status: 206, bytes: Buffer.from(bytes.subarray(start, Math.min(end + 1, bytes.length))), total: bytes.length, version: 'v1' }
  } } : null
  const works = (token: string | null): boolean => token !== null && value.response(token, new Request('morse://app/__channel-film/x', { headers: { range: 'bytes=0-9' } })).status === 206
  return { value, find, moved, asked, kept, videos, works }
}

test('#453-6: one film at a time: the next one takes the last one\'s address away; the reading ahead leaves the one that plays to itself', async () => {
  const { value, find, moved, works } = films({ a: 3 * mb, b: 40 * mb })
  const a = await value.open('1', find('a'), true); assert.ok(works(a)); assert.deepEqual(moved, ['a'])
  const b = await value.open('2', find('b'), true); assert.ok(works(b), 'whatever its size'); assert.ok(!works(a)); assert.deepEqual(moved.slice(-1), ['b'])
  value.close('1'); assert.ok(works(b), 'the last one\'s leaving does not take the next one\'s'); assert.deepEqual(moved.slice(-1), ['b'])
  value.close('2'); assert.ok(!works(b)); assert.deepEqual(moved.slice(-1), [null])
})

test('#453-7: videos not fetched by themselves: only one this device has; gone, no longer to be read or left while asked for, none', async () => {
  const { value, find, asked, kept, videos, works, moved } = films({ a: mb, b: mb })
  kept.set('a', Buffer.from(videos.get('a')!))
  assert.ok(works(await value.open('1', find('a'), false))); assert.equal(await value.open('2', find('b'), false), null); assert.deepEqual(asked, [])
  assert.equal(await value.open('3', find('none'), true), null); assert.deepEqual(moved.slice(-1), [null])
  let there = true; const c = await value.open('4', () => there ? find('b')() : null, true); assert.ok(works(c)); there = false; assert.ok(!works(c))
  const late = value.open('5', find('b'), true); value.close('5'); assert.equal(await late, null); assert.deepEqual(moved.slice(-1), [null])
  value.end(); assert.equal(await value.open('6', find('a'), true), null)
})

test('#453-8: the press goes on in the viewer from where the film stood, with the viewer\'s own sound', () => {
  const viewer = at('channels/channel-media-viewer.tsx')
  assert.match(viewer, /const stood = useRef<\{ key: string; at: number \} \| null>\(from === null \? null : \{ key: `\$\{initialPost\.id\}:\$\{initialIndex\}`, at: from \}\)/)
  // Read at the press: under the viewer the film is let go.
  assert.match(viewer, /const from = filmStood\(channelId, post\.id, index\)\n  controller\.showLayer\(/); assert.match(viewer, /initialIndex=\{index\} from=\{from\}/)
  // The place it was left in the viewer before is the place of one that did not play here.
  assert.match(viewer, /else restoreVideoPosition\(/)
})

test('#453-8b: and back in the list it goes on from where the viewer left it, as on Android', () => {
  const times = new FilmTimes(2), film = (currentTime: number, duration = 20): { currentTime: number; duration: number } => ({ currentTime, duration })
  assert.equal(times.at('a'), 0)
  times.keep('a', film(4)); times.keep('a', film(9.5)); assert.equal(times.at('a'), 9.5)
  // Closed before its length was known: where it stood is still where it is.
  times.keep('a', film(0, NaN)); times.keep('a', null); assert.equal(times.at('a'), 9.5)
  times.keep('b', film(1)); times.keep('a', film(2)); times.keep('c', film(3)); assert.deepEqual([times.at('a'), times.at('b'), times.at('c')], [2, 0, 3], 'the ones kept last')
  assert.match(at('channels/channel-media-viewer.tsx'), /return \(\) => \{\n      filmLeft\(channelId, post\.id, index, played\.current\)\n      saveVideoPosition\(played\.current/)
})

test('#453-9: none plays under a layer, in a hidden or locked window, saving power, or while something with sound plays or is recorded', () => {
  const film = at('channels/feed-film.tsx')
  for (const reason of [/usePageHidden\(\)/, /state\.layers\.length > 0/, /appLock\.locked/, /usePowerSaving\(\)\.active/, /usePlaybackOn\(\)/, /useRecordingNow\(\)/]) assert.match(film, reason)
  for (const recorder of ['history/voice-record.tsx', 'channels/inquiry-voice.tsx', 'history/round-video-record.tsx']) assert.match(at(recorder), /useRecordingHere\(phase === 'starting' \|\| phase === 'recording'\)/, recorder)
})

test('#453-10: the film never takes the press: it is the card\'s; its sound button is beside the card\'s button, not in it', () => {
  const css = at('styles/channels.css'), film = at('channels/feed-film.tsx')
  assert.match(css, /\.feed-film \{[^}]*position: absolute; inset: 0;[^}]*pointer-events: none/); assert.match(css, /\.feed-film-sound \{[^}]*pointer-events: auto/)
  assert.match(film, /aria-label=\{screen\.sound \? tr\('소리 끄기'\) : tr\('소리 켜기'\)\}/)
  assert.doesNotMatch(film, /controls|autoPlay/)
})

test('#987-3: the page number stands 12 in from the picture\'s top right, on 55 % black', () => {
  assert.match(at('styles/channels.css'), /\.channel-home-post-count \{ position: absolute; top: 12px; right: 12px;[^}]*background: rgb\(0 0 0 \/ \.55\)/)
})
