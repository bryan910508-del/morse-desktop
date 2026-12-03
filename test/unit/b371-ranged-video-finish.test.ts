import assert from 'node:assert/strict'
import { test } from 'node:test'
import { partBytes, RangedVideo, type RangeFetch } from '../../src/main/media/ranged-video'

// Review 11-30 01:0x (0.241.54 diff, ranged-video.ts:232): when the last part comes, finish() runs and used to zero every
// slice part — the very buffer fetchPart() hands back and response() copies only after `await this.part(index)`. A
// 2–4 part video opened the first time (nothing kept) could then go out with zeros where its last part should be.
function object(total: number): Buffer {
  const bytes = Buffer.alloc(total)
  for (let i = 0; i + 4 <= total; i += 4096) bytes.writeUInt32BE((i / 4096) + 1, i)
  bytes.writeUInt32BE(32, 0); bytes.write('ftyp', 4, 'latin1'); bytes.write('isom', 8, 'latin1')
  bytes.fill(0xab, total - 1024)
  return bytes
}
function server(bytes: Buffer): RangeFetch {
  return async (start, end, signal) => {
    await new Promise(resolve => setTimeout(resolve, 2))
    signal.throwIfAborted()
    return { status: 206, bytes: Buffer.from(bytes.subarray(start, end + 1)), total: bytes.length, version: 'v1' }
  }
}
function memory() {
  const kept = new Map<string, Buffer>()
  return { kept, read: async (path: string) => kept.get(path) ? Buffer.from(kept.get(path)!) : null,
    write: (path: string, bytes: Buffer) => { kept.set(path, Buffer.from(bytes)) }, delete: (paths: string[]) => { for (const path of paths) kept.delete(path) } }
}
const firstDiff = (a: Buffer, b: Buffer): number => { for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return i; return a.length === b.length ? -1 : Math.min(a.length, b.length) }

for (const parts of [1.5, 2.5, 3.5]) {
  test(`a ${parts}-part video opened the first time goes out whole — its last part is not zeroed by finish()`, async () => {
    const bytes = object(Math.round(parts * partBytes)), store = memory()
    const video = new RangedVideo({}, `chat_videos/c1/m${parts}.mp4`, server(bytes), store, () => {})
    assert.equal(await video.start(), 'stream')
    const response = video.response(new Request('morse://app/__media/x', { headers: { Range: 'bytes=0-' } }))
    const got = Buffer.from(await response.arrayBuffer())
    assert.equal(got.length, bytes.length)
    const last = got.subarray(Math.floor((bytes.length - 1) / partBytes) * partBytes)
    assert.equal(firstDiff(got, bytes), -1, `first differing byte at ${firstDiff(got, bytes)} of ${bytes.length}; last part all zero: ${last.every(byte => byte === 0)}`)
    // The file kept under the object's own key is the whole object too.
    await new Promise(resolve => setTimeout(resolve, 30))
    assert.ok(store.kept.get(`chat_videos/c1/m${parts}.mp4`)?.equals(bytes))
    video.close()
  })
}

test('close() zeroes what it holds once whole — the plain bytes do not stay after the viewer closes', async () => {
  const bytes = object(Math.round(2.5 * partBytes))
  const video = new RangedVideo({}, 'chat_videos/c1/mz.mp4', server(bytes), memory(), () => {})
  assert.equal(await video.start(), 'stream')
  const whole = await video.finish()
  assert.ok(whole.equals(bytes))
  video.close()
  assert.ok(whole.every(byte => byte === 0))
})
