import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { MediaCache } from '../../src/main/accounts/media-cache'
import type { MediaResource } from '../../src/main/media/media-document'
import { partBytes, type RangeFetch } from '../../src/main/media/ranged-video'
import { framePath, VideoFrames } from '../../src/main/media/video-frames'
import type { ReadCredentials } from '../../src/main/network/firestore-rpc'
import { frameSize, thumbFallsShort } from '../../src/renderer/src/history/video-frame'

// #613 (the user 12-23: «다른 사진이나 영상들도 다 뿌옇게», «휴대폰에서는 잘 보인다»): a chat video whose own picture is 160 px is drawn from its first frame.
const request = { requestId: 'r1', messageId: 'm1', version: '1:0', index: 0 }
const total = 5 * partBytes + 100
const video = Buffer.alloc(total, 1); video.write('\0\0\0\x18ftypisom', 0, 'latin1')
// A JPEG as a canvas writes it, as far as its size is told: SOI, one SOF0 with the height and width, SOS and its end.
const jpeg = (width: number, height: number): Buffer => Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, height >> 8, height & 255, width >> 8, width & 255, 1, 1, 0x11, 0, 0xff, 0xda, 0, 8, 1, 1, 0, 0, 63, 0, 1, 2, 3, 0xff, 0xd9])
function kit(over: Partial<MediaResource> = {}) {
  const kept = new Map<string, Buffer>(), reads: string[] = [], state = { line: true, there: true, path: 'chat_videos/a.mp4' }
  const cache = { read: async (path: string) => { const at = kept.get(path); return at ? Buffer.from(at) : null }, write: (path: string, bytes: Buffer) => { kept.set(path, Buffer.from(bytes)) },
    delete: (paths: string[]) => { for (const path of paths) kept.delete(path) } } as unknown as MediaCache
  const range: RangeFetch = async (start, end) => {
    reads.push(`${Math.floor(start / partBytes)}`)
    if (!state.line) throw new TypeError('fetch failed')
    return { status: 206, bytes: Buffer.from(video.subarray(start, end + 1)), total, version: 'v1' }
  }
  const resource = () => state.there ? { path: state.path, summary: { index: 0, kind: 'video', name: 'v', available: true, blind: false }, ...over } as unknown as MediaResource : null
  const credentials = { signal: new AbortController().signal, authorize: async () => { throw new Error('no line in a test') } } as unknown as ReadCredentials
  return { frames: new VideoFrames(credentials, resource, cache, () => range), kept, reads, state }
}
const limit = 8 << 20
const token = (answer: Awaited<ReturnType<VideoFrames['ask']>>): string => { assert.ok(answer && 'token' in answer, 'an address to draw it from'); return answer.token }

test('the frame is drawn from the pieces it needs, kept, and drawn from the device after that', async () => {
  const { frames, kept, reads } = kit()
  const first = await frames.ask('c1', request, limit), at = token(first); assert.deepEqual(reads, ['0'], 'the first piece only')
  assert.ok(first && 'at' in first && first.at === .1, 'a tenth of the way in, as iOS')
  // The player asks for the end, where a phone writes the index.
  const tail = await frames.response(at, new Request('morse://app/x', { headers: { Range: `bytes=${5 * partBytes}-` } }))
  assert.equal(tail.status, 206); assert.equal((await tail.arrayBuffer()).byteLength, 100)
  const head = await frames.response(at, new Request('morse://app/x', { headers: { Range: 'bytes=0-1023' } })); await head.arrayBuffer()
  await new Promise(resolve => setTimeout(resolve, 5)); assert.deepEqual(reads, ['0', '5'], 'and nothing ahead of it')
  const picture = jpeg(360, 640)
  assert.equal(frames.keep(at, picture), picture.toString('base64')); assert.ok(kept.has(framePath('chat_videos/a.mp4')))
  assert.equal(frames.response(at, new Request('morse://app/x')).status, 403, 'its address is closed')
  assert.deepEqual(await frames.ask('c1', request, 0), { frame: picture.toString('base64') }, 'drawn whatever the limit'); assert.equal(reads.length, 2)
  // Opened later, the pieces read for the frame are not read again.
  assert.ok([...kept.keys()].some(path => path.includes('#b371/')))
  frames.close()
})

test('nothing is read with automatic download off, for a one-time view, or for a message that is gone', async () => {
  const off = kit(); assert.equal(await off.frames.ask('c1', request, 0), null); assert.equal(await off.frames.ask('c1', request, partBytes), null); assert.equal(off.reads.length, 0)
  const blind = kit({ summary: { index: 0, kind: 'video', name: 'v', available: true, blind: true } }); assert.equal(await blind.frames.ask('c1', request, limit), null); assert.equal(blind.reads.length, 0)
  const other = kit({ path: 'chat_media/a.jpg' }); assert.equal(await other.frames.ask('c1', request, limit), null); assert.equal(other.reads.length, 0)
  const gone = kit(); gone.state.there = false; assert.equal(await gone.frames.ask('c1', request, limit), null)
  for (const each of [off, blind, other, gone]) each.frames.close()
})

test('a line that dropped or a bubble that left asks again; a video this device cannot draw does not', async () => {
  const { frames, reads, state } = kit()
  state.line = false; assert.equal(await frames.ask('c1', request, limit), null)
  state.line = true; let at = token(await frames.ask('c1', request, limit))
  state.line = false; await assert.rejects((await frames.response(at, new Request('morse://app/x', { headers: { Range: `bytes=${4 * partBytes}-` } }))).arrayBuffer())
  assert.equal(frames.keep(at, new Uint8Array()), null, 'not drawn, for the line')
  state.line = true; at = token(await frames.ask('c1', request, limit)); assert.equal(frames.keep(at, null), null, 'it left the screen')
  at = token(await frames.ask('c1', request, limit)); assert.equal(frames.keep(at, new Uint8Array()), null)
  const before = reads.length; assert.equal(await frames.ask('c1', request, limit), null, 'one that cannot be drawn'); assert.equal(reads.length, before)
  state.path = 'chat_videos/b.mp4'; at = token(await frames.ask('c1', request, limit)); assert.equal(frames.keep(at, jpeg(1280, 720)), null, 'larger than a bubble needs is not kept')
  frames.close()
})

test('the window: 800 px on the long side, one at a time, the bubble keeps its blur only until the frame is there', () => {
  assert.deepEqual(frameSize(1080, 1920), { width: 450, height: 800 }); assert.deepEqual(frameSize(320, 200), { width: 320, height: 200 })
  const bubble = readFileSync('src/renderer/src/history/message.tsx', 'utf8')
  assert.match(bubble, /const placeholder = preview \|\| part\.blind \? '' : frame \|\| carried \|\| fetched/)
  assert.match(bubble, /media-thumb\$\{frame \|\| sharpThumb \? ' sharp' : ''\}/)
  assert.match(bubble, /useVideoFrame\(tile, accountUid, chatId, message, part\.index, part\.kind === 'video' && part\.available && !part\.blind && \(!albumPlaceholder\(message\.mediaMetadata, part\.index\) \|\| sharpThumb === false \|\| shortThumb\), !grid\)/)
  assert.match(readFileSync('src/renderer/src/history/round-video.tsx', 'utf8'), /round-video-thumb\$\{frame \|\| sharp \? ' sharp' : ''\}/, 'a round one too')
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /if \(locked\) \{ this\.photoPreviews\.clear\(\); this\.videoFrames\.clear\(\)/)
})

// 12-24, on the test accounts: a video sent from Desktop came with a 320×180 picture, drawn over 640×360 of the screen's pixels and never replaced.
test('a picture that would be drawn larger than it is gives way to the first frame, where the video has more', () => {
  const place = { width: 320, height: 180 }, film = { width: 1280, height: 720 }, small = { width: 320, height: 180 }
  assert.equal(thumbFallsShort(place, small, film, 2), true, 'as it was seen'); assert.equal(thumbFallsShort(place, small, film, 1), false, 'enough on a 1x screen')
  assert.equal(thumbFallsShort(place, small, { width: 320, height: 180 }, 2), false, 'the video is no larger'); assert.equal(thumbFallsShort(place, small, undefined, 2), true, 'a size the message does not say')
  assert.equal(thumbFallsShort(place, { width: 600, height: 338 }, film, 2), false, 'a little under, as a photo in a bubble (bubbleSlack)'); assert.equal(thumbFallsShort(place, { width: 0, height: 0 }, film, 2), false)
  // Cut to a square of an album: what counts is the whole picture behind it.
  assert.equal(thumbFallsShort({ width: 180, height: 180 }, small, film, 2), true); assert.equal(thumbFallsShort({ width: 90, height: 90 }, small, film, 2), false)
  for (const [file, name] of [['message.tsx', 'tile'], ['round-video.tsx', 'place']]) assert.match(readFileSync(`src/renderer/src/history/${file}`, 'utf8'), new RegExp(`thumbFallsShort\\(${name}\\.current\\.getBoundingClientRect\\(\\), size`), file)
})
