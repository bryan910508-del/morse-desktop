import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mock, test } from 'node:test'
import { downloadToEnd } from '../../src/main/media/download-to-end'
import type { MediaResource } from '../../src/main/media/media-document'
import { MediaSession } from '../../src/main/media/media-session'
import type { ReadCredentials } from '../../src/main/network/firestore-rpc'

// #630 (review 12-23): an attachment was given up two minutes after it began, however well it came, and a line cut near its end began it
// anew. No test asks a network: the server here is a function that answers with a body made in the test.
const settle = (milliseconds = 5) => new Promise(resolve => setTimeout(resolve, milliseconds))
const account = () => ({ signal: new AbortController().signal, authorize: async () => ({ idToken: 'token', appCheckToken: 'check' }) }) as unknown as ReadCredentials
const resource: MediaResource = { path: 'chat_files/c1/f1', summary: { index: 0, kind: 'file', name: 'film.bin', available: true, blind: false } }
const whole = Buffer.from(Array.from({ length: 1000 }, (_, at) => (at * 7 + 1) % 251))
type Ask = { range: string | null; signal: AbortSignal }
async function serving(answer: (ask: Ask, count: number) => Response, run: (asks: Ask[]) => Promise<void>): Promise<void> {
  const net = globalThis.fetch, asks: Ask[] = []
  globalThis.fetch = (async (_url: string, init: RequestInit) => { const ask = { range: new Headers(init.headers).get('range'), signal: init.signal! }; asks.push(ask); return answer(ask, asks.length) }) as unknown as typeof fetch
  try { await run(asks) } finally { globalThis.fetch = net }
}
// A body that gives its pieces, then ends, breaks, or says nothing more until it is given up.
function body(ask: Ask, pieces: Buffer[], end: 'end' | 'cut' | 'silent', every = 0): ReadableStream<Uint8Array> {
  let at = 0
  return new ReadableStream<Uint8Array>({ start(controller) { ask.signal.addEventListener('abort', () => { try { controller.error(ask.signal.reason) } catch { /* ended */ } }, { once: true }) },
    async pull(controller) {
      if (every) await settle(every)
      if (at < pieces.length) { controller.enqueue(new Uint8Array(pieces[at++]!)); return }
      if (end === 'end') controller.close(); else if (end === 'cut') controller.error(new TypeError('terminated')); else await new Promise(() => {})
    } }, { highWaterMark: 0 })
}
const first = (ask: Ask, upTo: number, end: 'cut' | 'silent', tag = '"v1"') => new Response(body(ask, [whole.subarray(0, 100), whole.subarray(100, upTo)], end), { headers: { 'content-length': '1000', etag: tag } })
const rest = (ask: Ask, from: number, to = 1000, end: 'end' | 'cut' = 'end', tag = '"v1"', total = 1000) => new Response(body(ask, [whole.subarray(from, to)], end),
  { status: 206, headers: { 'content-length': String(1000 - from), 'content-range': `bytes ${from}-999/${total}`, etag: tag } })
const fetched = (progress: (loaded: number, total: number | null) => void = () => {}, waits = [1, 1, 1]) => downloadToEnd(account(), resource, new AbortController().signal, () => {}, progress, waits)

test('#630: 50 MB that comes slowly and never stops is not given up', async () => {
  // A second here is a millisecond: the old end of two minutes comes after 120 ms, and this body takes longer.
  const real = AbortSignal.timeout, mega = Buffer.alloc(1024 * 1024, 3); mega[0] = 1
  AbortSignal.timeout = (milliseconds: number) => real.call(AbortSignal, Math.max(1, milliseconds / 1000))
  try {
    await serving(ask => new Response(body(ask, Array.from({ length: 50 }, () => mega), 'end', 6), { headers: { 'content-length': String(50 * mega.length), etag: '"v1"' } }), async asks => {
      const media = new MediaSession(account(), () => resource, () => {}), began = Date.now()
      const ready = await media.open('c1', { requestId: 'r1', messageId: 'm1', version: '1:0', index: 0 })
      assert.ok(Date.now() - began > 200); assert.deepEqual([ready.presentation, ready.size, asks.length], ['file', 50 * mega.length, 1]); await media.close()
    })
  } finally { AbortSignal.timeout = real }
  for (const file of ['media-session.ts', 'opened-files.ts']) { const text = readFileSync(`src/main/media/${file}`, 'utf8'); assert.doesNotMatch(text, /AbortSignal\.timeout\(/, file); assert.match(text, /await downloadToEnd\(/, file) }
})

test('#630: one that stops is given up after 30 seconds without a byte, and the rest alone is asked for', async () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  const turns = async () => { for (let step = 0; step < 60; step++) await new Promise(resolve => setImmediate(resolve)) }
  try {
    await serving((ask, count) => count === 1 ? first(ask, 400, 'silent') : rest(ask, 400), async asks => {
      const seen: number[] = [], done = fetched(loaded => seen.push(loaded), [1000])
      await turns(); assert.equal(asks.length, 1)
      mock.timers.tick(29_999); await turns(); assert.equal(asks[0]!.signal.aborted, false)
      mock.timers.tick(1); await turns(); assert.equal(asks[0]!.signal.aborted, true); assert.equal(asks.length, 1)
      mock.timers.tick(1000); await turns()
      assert.ok((await done).equals(whole)); assert.deepEqual(asks.map(ask => ask.range), [null, 'bytes=400-'])
      assert.deepEqual([...seen].sort((one, other) => one - other), seen, 'the ring never goes back')
    })
  } finally { mock.timers.reset() }
})

test('#630: a line cut again and again still brings it to its end while some of it comes; one that brings nothing ends', async () => {
  await serving((ask, count) => count === 1 ? first(ask, 200, 'cut') : rest(ask, count * 100, count * 100 + 100, count * 100 + 100 < 1000 ? 'cut' : 'end'), async asks => {
    assert.ok((await fetched()).equals(whole)); assert.equal(asks.length, 9, 'more often than it may fail in a row')
  })
  await serving((ask, count) => { if (count === 1) return first(ask, 400, 'cut'); throw new TypeError('fetch failed') }, async asks => {
    await assert.rejects(fetched(), /fetch failed/); assert.deepEqual(asks.map(ask => ask.range), [null, 'bytes=400-', 'bytes=400-', 'bytes=400-'])
  })
  await serving((ask, count) => count === 1 ? first(ask, 400, 'cut') : new Response(null, { status: 404 }), async asks => { await assert.rejects(fetched(), /삭제되었거나 없습니다/); assert.equal(asks.length, 2, 'refused: not asked again') })
})

test('#630: the pieces of two different files are never put together', async () => {
  const other = Buffer.from(whole).reverse(), all = (ask: Ask) => new Response(body(ask, [other], 'end'), { headers: { 'content-length': '1000', etag: '"v2"' } })
  // Another version, another size, or another place than was asked for.
  for (const wrong of [(ask: Ask) => rest(ask, 400, 1000, 'end', '"v2"'), (ask: Ask) => rest(ask, 400, 1000, 'end', '"v1"', 1200), (ask: Ask) => rest(ask, 300), () => new Response(null, { status: 416 })])
    await serving((ask, count) => count === 1 ? first(ask, 400, 'cut') : count === 2 ? wrong(ask) : all(ask), async asks => {
      assert.ok((await fetched()).equals(other)); assert.deepEqual(asks.map(ask => ask.range), [null, 'bytes=400-', null])
    })
  // A server that answers with the whole of it, and one that did not say which version it gave.
  await serving((ask, count) => count === 1 ? first(ask, 400, 'cut') : all(ask), async asks => { assert.ok((await fetched()).equals(other)); assert.equal(asks.length, 2) })
  await serving((ask, count) => count === 1 ? new Response(body(ask, [whole.subarray(0, 400)], 'cut'), { headers: { 'content-length': '1000' } }) : all(ask), async asks => {
    assert.ok((await fetched()).equals(other)); assert.deepEqual(asks.map(ask => ask.range), [null, null])
  })
})
