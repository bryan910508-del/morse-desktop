import assert from 'node:assert/strict'
import { test } from 'node:test'
import { packSlice, partBytes, RangedVideo, type RangeFetch } from '../../src/main/media/ranged-video'

// Review 12-01 11:0x ① (12-01 10:4x observation P3): a part that arrives just as the viewer closes, or as its target
// changes, was put into a slice made after close() (ranged-video.ts fetchPart → put → slice) or dropped without being
// zeroed, so its plain bytes stayed in memory; a slice read back from the disk left the read copy in plain too. Every
// caller of the shared download gets its own copy (shared-downloads.ts:7 · :80), so each is zeroed where it is let go.
// tdesktop takes a loaded part only while the reader still streams (media_streaming_reader.cpp:871-873 _streamingActive,
// cleared by stopStreaming :929-930 @42f8a36d4).
const total = 20 * partBytes + 300 * 1024
function object(): Buffer {
  const bytes = Buffer.alloc(total)
  for (let i = 0; i < total; i += 4096) bytes.writeUInt32BE(i + 1, i)
  bytes.writeUInt32BE(32, 0); bytes.write('ftyp', 4, 'latin1'); bytes.write('isom', 8, 'latin1')
  return bytes
}
const path = 'chat_videos/c1/m1.mp4'
function memory() {
  const kept = new Map<string, Buffer>(), handed: Buffer[] = []
  return { kept, handed, read: async (key: string) => { const raw = kept.get(key); if (!raw) return null; const copy = Buffer.from(raw); handed.push(copy); return copy },
    write: (key: string, bytes: Buffer) => { kept.set(key, Buffer.from(bytes)) }, delete: (keys: string[]) => { for (const key of keys) kept.delete(key) } }
}
function server(bytes: Buffer, asked: (index: number) => void = () => {}) {
  const fetch: RangeFetch = async (start, end, signal) => {
    asked(start / partBytes)
    await new Promise(resolve => setTimeout(resolve, 1))
    signal.throwIfAborted()
    return { status: 206, bytes: Buffer.from(bytes.subarray(start, end + 1)), total: bytes.length, version: 'v1' }
  }
  return fetch
}
const zero = (bytes: Buffer): boolean => bytes.every(byte => byte === 0)
// Every Buffer.from made while `run` goes, so the copies the shared download hands out can be looked at afterwards.
async function watching(run: () => Promise<void>): Promise<Buffer[]> {
  const made: Buffer[] = [], from = Buffer.from
  ;(Buffer as unknown as { from: (...args: unknown[]) => Buffer }).from = (...args: unknown[]) => { const made1 = (from as (...a: unknown[]) => Buffer).apply(Buffer, args); made.push(made1); return made1 }
  try { await run() } finally { (Buffer as unknown as { from: typeof from }).from = from }
  return made
}
const settle = () => new Promise(resolve => setTimeout(resolve, 40))

test('W-1 a part that arrives as the viewer closes is zeroed, not kept in a slice made after close', async () => {
  const bytes = object(), store = memory()
  let armed = false, video: RangedVideo | null = null
  const held = (): number => (video as unknown as { slices: Map<number, unknown> }).slices.size
  const made = await watching(async () => {
    video = new RangedVideo({}, path, server(bytes), store, () => { if (armed) { armed = false; video!.close() } })
    await video.start()
    armed = true
    await video.part(9).catch(() => {})
    await settle()
  })
  assert.equal(held(), 0, 'no slice after close')
  const plain = made.filter(copy => copy.length === partBytes && !zero(copy) && ![...store.kept.values()].includes(copy))
  assert.deepEqual(plain.map(copy => copy.readUInt32BE(4096)), [], 'no part left in plain')
})

test('W-2 a part whose target changed as it arrived is zeroed', async () => {
  const bytes = object(), store = memory()
  let armed = false
  const made = await watching(async () => {
    const video = new RangedVideo({}, path, server(bytes), store, () => { if (armed) { armed = false; throw new Error('moved') } })
    await video.start()
    armed = true
    await assert.rejects(video.part(9))
    video.close()
  })
  const plain = made.filter(copy => copy.length === partBytes && !zero(copy) && ![...store.kept.values()].includes(copy))
  assert.deepEqual(plain.map(copy => copy.readUInt32BE(4096)), [])
})

test('W-3 a slice read back from the disk leaves no plain read copy, and nothing after close', async () => {
  const bytes = object(), store = memory()
  const parts = [Buffer.from(bytes.subarray(0, partBytes)), Buffer.from(bytes.subarray(partBytes, 2 * partBytes)), ...Array(6).fill(null)]
  store.write(`${path}#b371/${total}/v1/s0`, packSlice(parts))
  store.write(`${path}#b371/meta`, Buffer.from(JSON.stringify({ total, version: 'v1', parts: [0, 1] })))
  const asked: number[] = []
  const video = new RangedVideo({}, path, server(bytes, index => asked.push(index)), store, () => {})
  assert.equal(await video.start(), 'stream')
  assert.ok((await video.part(1)).equals(bytes.subarray(partBytes, 2 * partBytes)), 'part 1 from the disk')
  assert.deepEqual(asked, [], '#1211: nor part 0 from the server')
  assert.ok(store.handed.filter(copy => copy.length > 1024).length > 0)
  assert.ok(store.handed.filter(copy => copy.length > 1024).every(zero), 'the read copy is zeroed once its parts are held')
  video.close()
})

test('W-4 a slice read that comes back after close is zeroed and not held', async () => {
  const bytes = object(), store = memory()
  const parts = [null, null, null, null, null, null, null, null] as (Buffer | null)[]
  parts[0] = Buffer.from(bytes.subarray(8 * partBytes, 9 * partBytes))
  store.write(`${path}#b371/${total}/v1/s1`, packSlice(parts))
  store.write(`${path}#b371/meta`, Buffer.from(JSON.stringify({ total, version: 'v1', parts: [8] })))
  let release: () => void = () => {}
  const gate = new Promise<void>(resolve => { release = resolve })
  const read = store.read
  store.read = async (key: string) => { if (key.endsWith('/s1')) await gate; return await read(key) }
  const video = new RangedVideo({}, path, server(bytes), store, () => {})
  await video.start()
  const reading = video.part(8).catch(() => null)
  await settle()
  video.close(); release()
  // Null-ness only: a 1 MiB part in a failure message stalls the reporter (the first red, 12-01 11:13, reported 3 of 4).
  assert.equal((await reading) === null, true, 'closed: no part handed back')
  assert.equal((video as unknown as { slices: Map<number, unknown> }).slices.size, 0)
  assert.ok(store.handed.filter(copy => copy.length > 1024).every(zero))
})
