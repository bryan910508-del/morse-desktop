import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import { keptBytes, partBytes, RangedVideo, sliceBytes, type RangeFetch } from '../../src/main/media/ranged-video'

// Review 12-04 09:1x (security pass of rehearsal 0315 -7 … -12, P1): finish() gathers every part and joins them. The
// parts it gathers are the slices' own buffers; a video past three slices (24 MiB) makes unload() let the oldest slice
// go while finish() is still gathering, and 537bd5c2 ⓑ zeroes a part let go after that turn (wipeLater) — so the parts
// finish() already holds turned to zeros before the join: with a digest the whole file «differs» and what was kept is
// deleted; without one, a file with zeros is kept, saved and played. The joined file is the object, byte for byte.
function object(total: number): Buffer {
  const bytes = Buffer.alloc(total)
  for (let i = 0; i + 4 <= total; i += 4096) bytes.writeUInt32BE((i / 4096) + 1, i)
  bytes.writeUInt32BE(32, 0); bytes.write('ftyp', 4, 'latin1'); bytes.write('isom', 8, 'latin1')
  return bytes
}
function server(bytes: Buffer, digest?: string): RangeFetch {
  return async (start, end, signal) => {
    await new Promise(resolve => setTimeout(resolve, 1))
    signal.throwIfAborted()
    return { status: 206, bytes: Buffer.from(bytes.subarray(start, end + 1)), total: bytes.length, version: 'v1', ...(digest ? { digest } : {}) }
  }
}
function memory() {
  const kept = new Map<string, Buffer>()
  return { kept, read: async (path: string) => kept.get(path) ? Buffer.from(kept.get(path)!) : null,
    write: (path: string, bytes: Buffer) => { kept.set(path, Buffer.from(bytes)) }, delete: (paths: string[]) => { for (const path of paths) kept.delete(path) } }
}
const firstDiff = (a: Buffer, b: Buffer): number => { for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return i; return a.length === b.length ? -1 : Math.min(a.length, b.length) }

for (const digested of [false, true]) {
  test(`RF-${digested ? 2 : 1} a video past three slices finishes whole, byte for byte${digested ? ' — its digest matches' : ''}, and is kept so`, { timeout: 60000 }, async () => {
    const bytes = object(4 * sliceBytes + partBytes / 2), store = memory()
    const digest = digested ? createHash('md5').update(bytes).digest('base64') : undefined
    const video = new RangedVideo({}, `chat_videos/c1/big${digested ? 'd' : ''}.mp4`, server(bytes, digest), store, () => {})
    assert.equal(await video.start(), 'stream')
    const whole = Buffer.from(await video.finish())
    assert.equal(firstDiff(whole, bytes), -1, `first differing byte at ${firstDiff(whole, bytes)} of ${bytes.length}`)
    // #1211: over 32 MiB it stays in its slices, and is put together from them without the server.
    assert.equal(store.kept.has(`chat_videos/c1/big${digested ? 'd' : ''}.mp4`), false)
    video.close()
    const kept = await keptBytes(store, `chat_videos/c1/big${digested ? 'd' : ''}.mp4`)
    assert.ok(kept?.equals(bytes), 'what is kept is the object')
  })
}
