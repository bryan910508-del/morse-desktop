import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { RangeInterrupted } from '../../src/main/network/range-retry'
import type { ReadCredentials } from '../../src/main/network/firestore-rpc'
import { MediaFailure } from '../../src/main/media/download-media'
import type { MediaResource } from '../../src/main/media/media-document'
import type { RangeFetch } from '../../src/main/media/ranged-video'
import { RoundLoops } from '../../src/main/media/round-loops'
import { roundLoopPlays } from '../../src/renderer/src/history/round-loop'
import { roundLoopBytes, roundLoopLimit } from '../../src/shared/auto-download'
import type { MediaRequest } from '../../src/shared/media'

// #631 (the user 12-23): a round video plays by itself in its bubble, silent, while it can be seen; pressed, from the start with sound.
const mb = 1024 * 1024
function film(size: number, brand = 'ftyp'): Buffer {
  const bytes = Buffer.alloc(size, 7); bytes.writeUInt32BE(32, 0); bytes.write(brand, 4, 'latin1'); bytes.write('isom', 8, 'latin1'); return bytes
}
function memory() {
  const kept = new Map<string, Buffer>()
  return { kept, has: async (path: string) => kept.has(path), read: async (path: string) => kept.has(path) ? Buffer.from(kept.get(path)!) : null,
    write: (path: string, bytes: Buffer) => { kept.set(path, Buffer.from(bytes)) }, delete: (paths: string[]) => { for (const path of paths) kept.delete(path) } }
}
const request = (requestId: string, messageId = 'm1'): MediaRequest => ({ requestId, messageId, version: '1:0', index: 0 })
function place(videos: Record<string, Buffer>, options: { fail?: () => Error | null; status?: number } = {}) {
  const asked: string[] = [], cache = memory(), gone = new Set<string>()
  const of = (path: string, extra: Partial<MediaResource> = {}): MediaResource => ({ path, streamable: true, round: true, summary: { index: 0, kind: 'video', name: 'v', available: true, blind: false }, ...extra })
  const resources = new Map<string, MediaResource>(Object.keys(videos).map(path => [path, of(path)]))
  const range = (resource: MediaResource): RangeFetch => async (start, end, signal) => {
    asked.push(`${resource.path} ${start}`); await new Promise(go => setTimeout(go, 1)); signal.throwIfAborted()
    const failure = options.fail?.(); if (failure) throw failure
    const bytes = videos[resource.path!]!
    return { status: options.status ?? 206, bytes: Buffer.from(bytes.subarray(start, Math.min(end + 1, bytes.length))), total: bytes.length, version: 'v1' }
  }
  let downloads = 0
  const loops = new RoundLoops({ signal: new AbortController().signal } as unknown as ReadCredentials, (_chat, asks) => gone.has(asks.messageId) ? null : resources.get(asks.messageId) ?? null, cache, range,
    async (_credentials, resource, _signal, _current, progress) => { downloads++; const bytes = videos[resource.path!]!; progress(1000, bytes.length); return Buffer.from(bytes) })
  return { loops, asked, cache, gone, resources, of, downloads: () => downloads }
}
const body = async (response: Response): Promise<Buffer> => Buffer.from(await response.arrayBuffer())
const read = (loops: RoundLoops, token: string | null, range?: string): Promise<Buffer> => body(loops.response(token!, new Request('morse://app/__round-loop/x', range ? { headers: { range } } : {})))

test('#631-1: several play at once, each from its own address as it comes; let go, its address answers nothing more', async () => {
  const videos = { a: film(3 * mb + 9), b: film(mb) }, { loops, cache } = place(videos)
  const a = await loops.open('c', request('r1', 'a'), roundLoopBytes), b = await loops.open('c', request('r2', 'b'), roundLoopBytes)
  assert.ok(a && b && a !== b)
  assert.ok((await read(loops, a)).equals(videos.a)); assert.ok((await read(loops, b, 'bytes=10-19')).equals(videos.b.subarray(10, 20)))
  for (let i = 0; i < 200 && !cache.kept.has('a'); i++) await new Promise(go => setTimeout(go, 2))
  assert.ok(cache.kept.get('a')!.equals(videos.a), 'played whole, it is kept')
  loops.close('r1')
  assert.equal(loops.response(a!, new Request('morse://app/x')).status, 403); assert.equal(loops.response(b!, new Request('morse://app/x')).status, 200)
  loops.clear(); assert.equal(loops.response(b!, new Request('morse://app/x')).status, 403)
})

test('#631-2: one here already asks the server for nothing and has no size limit; the setting off, only such a one plays', async () => {
  const videos = { a: film(20 * mb), b: film(mb) }, { loops, cache, asked } = place(videos)
  cache.kept.set('a', videos.a)
  assert.ok((await read(loops, await loops.open('c', request('r1', 'a'), 0), 'bytes=0-9')).equals(videos.a.subarray(0, 10)))
  assert.equal(await loops.open('c', request('r2', 'b'), 0), null); assert.equal(asked.length, 0)
})

test('#631-3: over the limit it is not played, and is not asked for again while the app runs', async () => {
  const { loops, asked, cache } = place({ a: film(16 * mb) })
  assert.equal(await loops.open('c', request('r1', 'a'), roundLoopBytes), null); assert.equal(asked.length, 1); assert.equal(cache.kept.size, 0)
  assert.equal(await loops.open('c', request('r2', 'a'), roundLoopBytes), null); assert.equal(asked.length, 1)
  assert.ok(await loops.open('c', request('r3', 'a'), 20 * mb), 'the limit raised')
})

test('#631-4: one that cannot be read in pieces, or that the window could not play so, is played when all of it is here', async () => {
  const videos = { a: film(2 * mb), long: film(16 * mb) }, one = place(videos, { status: 200 })
  assert.ok((await read(one.loops, await one.loops.open('c', request('r1', 'a'), roundLoopBytes))).equals(videos.a)); assert.equal(one.downloads(), 1); assert.ok(one.cache.kept.has('a'))
  assert.equal(await one.loops.open('c', request('r2', 'long'), roundLoopBytes), null, 'the limit holds there too')
  const two = place(videos), token = await two.loops.open('c', request('r1', 'a'), roundLoopBytes, true)
  assert.ok(two.cache.kept.has('a'), 'all of it came before the answer'); assert.ok((await read(two.loops, token)).equals(videos.a))
})

test('#631-5: a one-time view, an ordinary video, a file that is no video and a message gone do not play', async () => {
  const { loops, resources, of, gone, asked } = place({ a: film(mb), b: film(mb), c: film(mb), d: film(mb, 'mdat') })
  resources.set('a', of('a', { summary: { index: 0, kind: 'video', name: 'v', available: true, blind: true } })); const { round: _round, ...ordinary } = of('b'); resources.set('b', ordinary)
  assert.equal(await loops.open('c', request('r1', 'a'), roundLoopBytes), null); assert.equal(await loops.open('c', request('r2', 'b'), roundLoopBytes), null); assert.equal(asked.length, 0)
  assert.equal(await loops.open('c', request('r3', 'd'), roundLoopBytes), null)
  const token = await loops.open('c', request('r4', 'c'), roundLoopBytes); assert.ok(token)
  gone.add('c'); assert.equal(loops.response(token!, new Request('morse://app/x')).status, 403, 'deleted while it plays')
})

test('#631-6: a line that dropped is told apart from a refusal; left while it is being asked for, nothing is opened', async () => {
  let failure: Error | null = new RangeInterrupted('dropped')
  const { loops } = place({ a: film(mb) }, { fail: () => failure })
  await assert.rejects(loops.open('c', request('r1', 'a'), roundLoopBytes))
  failure = new MediaFailure('no'); assert.equal(await loops.open('c', request('r2', 'a'), roundLoopBytes), null)
  failure = null; const asking = loops.open('c', request('r3', 'a'), roundLoopBytes); loops.close('r3'); assert.equal(await asking, null)
  loops.end(); assert.equal(await loops.open('c', request('r4', 'a'), roundLoopBytes), null)
})

test('#631-7: how much comes by itself: off is off, else at least 15 MB as on Android', () => {
  assert.equal(roundLoopLimit(0), 0); assert.equal(roundLoopLimit(8 * mb), 15 * mb); assert.equal(roundLoopLimit(200 * mb), 200 * mb); assert.equal(roundLoopLimit(Number.NaN), 0)
})

test('#631-8: it plays only where it can be seen', () => {
  assert.equal(roundLoopPlays({ onScreen: true, hidden: false, covered: false }), true)
  for (const state of [{ onScreen: false, hidden: false, covered: false }, { onScreen: true, hidden: true, covered: false }, { onScreen: true, hidden: false, covered: true }]) assert.equal(roundLoopPlays(state), false)
})

test('#631-9: playing by itself never goes through what a press does: no player, no opened attachment', () => {
  const loop = readFileSync('src/renderer/src/history/round-loop.ts', 'utf8'), view = readFileSync('src/renderer/src/history/round-video.tsx', 'utf8'), main = readFileSync('src/main/media/round-loops.ts', 'utf8')
  assert.doesNotMatch(loop, /openMedia|startPlayback/)
  assert.equal(view.match(/startPlayback\(/g)!.length, 1, 'the player gets it in sound() alone'); assert.equal(view.match(/openMedia\(/g)!.length, 1)
  assert.match(view, /element\.loop = false; element\.muted = false\n/); assert.match(view, /element\.muted = true; element\.loop = true/)
  assert.match(view, /if \(loop\.url\) \{ if \(video\.current\) sound\(video\.current, 0\) \} else if \(loop\.state !== 'opening'\) void open\(\)/, 'a press starts it over')
  assert.doesNotMatch(main, /viewed|markRead|MediaSession\b/)
  const index = readFileSync('src/main/index.ts', 'utf8')
  assert.match(index, /pathname\.startsWith\('\/__round-loop\/'\)\) \{\n\s+if \(shutdown !== 'running' \|\| screenLocked/)
})

// #665 (review 12-24): one opened by the press and broken on the way stayed «open» here, and the bar said it played: every later press only turned.
test('#665 a round video that broke while it played with sound is let go, so the next press opens it anew', () => {
  const source = readFileSync('src/renderer/src/history/round-video.tsx', 'utf8'), broken = source.slice(source.indexOf('  function failed(): void {'), source.indexOf('  const length = Number.isFinite'))
  assert.match(broken, /if \(opened \|\| sounding\) endPlayback\(played\.current\)/, 'the player lets it go: what it holds, not the element React is changing')
  assert.match(broken, /if \(opened\) \{\n\s+const id = request\.current; request\.current = null; setOpened\(null\)\n\s+if \(id\) void window\.morse\.closeMedia\(accountUid, id\)/)
  // What the next press looks at: nothing asked for, not in the player.
  assert.match(source, /if \(state !== 'loading' \|\| request\.current \|\| sounding\) return\n\s+if \(loop\.url\)[^\n]*else if \(loop\.state !== 'opening'\) void open\(\)/)
  assert.match(source, /if \(state !== 'loading' && available\) setState\('loading'\)/)
})
