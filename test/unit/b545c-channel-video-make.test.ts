import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { postVideoSize } from '../../src/main/media/post-video-size'
import { postMediaPart } from '../../src/shared/channel-post-photo'

// #545 S3: a picked video is made in the window into what is sent (iOS AVAssetExportPreset1280x720, the picture at
// 0.1 s as JPEG 0.7); main reads the size from the MP4's own video track — the window's encoder writes a fragmented
// MP4 whose movie header has no length — and takes the length the window measured, a minute at most.
const box = (type: string, ...parts: Uint8Array[]): Uint8Array => {
  const size = 8 + parts.reduce((sum, part) => sum + part.byteLength, 0), out = new Uint8Array(size), view = new DataView(out.buffer)
  view.setUint32(0, size); out.set([...type].map(char => char.charCodeAt(0)), 4)
  let at = 8; for (const part of parts) { out.set(part, at); at += part.byteLength }
  return out
}
const trackHeader = (width: number, height: number, version = 0): Uint8Array => {
  const body = new Uint8Array(version === 1 ? 96 : 84), view = new DataView(body.buffer)
  body[0] = version; const at = version === 1 ? 88 : 76
  view.setUint32(at, width * 65536); view.setUint32(at + 4, height * 65536)
  return body
}
const handler = (kind: string): Uint8Array => { const body = new Uint8Array(24); body.set([...kind].map(char => char.charCodeAt(0)), 8); return body }
const track = (kind: string, width: number, height: number, version = 0) => box('trak', box('tkhd', trackHeader(width, height, version)), box('mdia', box('hdlr', handler(kind))))
const file = (...movie: Uint8Array[]) => { const parts = [box('ftyp', new Uint8Array(8)), box('moov', box('mvhd', new Uint8Array(100)), ...movie), box('moof', new Uint8Array(16)), box('mdat', new Uint8Array(64))]
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.byteLength, 0)); let at = 0; for (const part of parts) { out.set(part, at); at += part.byteLength } return out }

test('#545 main reads a fragmented MP4\'s picture size from its video track, sound track or not', () => {
  assert.deepEqual(postVideoSize(file(track('soun', 0, 0), track('vide', 1280, 720))), { width: 1280, height: 720 })
  assert.deepEqual(postVideoSize(file(track('vide', 720, 1280, 1))), { width: 720, height: 1280 })
  assert.throws(() => postVideoSize(file(track('soun', 0, 0))), 'no picture')
  assert.throws(() => postVideoSize(file(track('vide', 1280, 720), track('vide', 640, 360))), 'two pictures')
  assert.throws(() => postVideoSize(file(track('vide', 1280, 720)).subarray(8)), 'no ftyp first')
  const cut = file(track('vide', 1280, 720)); assert.throws(() => postVideoSize(cut.subarray(0, 40)), 'cut short')
})

test('#545 a video handed to main carries the length the window measured, a minute at most', () => {
  const video = file(track('vide', 1280, 720)), poster = Uint8Array.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0, 10, 0, 10, 0x03, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1,
    0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0x12, 0xff, 0xd9])
  const part = postMediaPart({ video, poster, duration: 12.3456 })
  assert.equal(part.kind, 'video'); assert.equal((part as { duration: number }).duration, 12.346)
  for (const duration of [0, -1, 61, Number.NaN, '12']) assert.throws(() => postMediaPart({ video, poster, duration }), String(duration))
  assert.throws(() => postMediaPart({ video, poster, duration: 3, extra: 1 }))
})

test('#545 the window makes it at 720p, a minute, about 2.5 Mbit/s, the picture at 0.1 s as a post photo, the sound never aloud', () => {
  const make = readFileSync('src/renderer/src/channels/channel-post-video.ts', 'utf8')
  assert.match(make, /export const postVideoBitrate = 2_500_000/)
  // S4: over a minute, the chosen minute is made (b545d), no longer refused.
  assert.doesNotMatch(make, /PostVideoTooLong/)
  assert.match(make, /return postJPEG\(quality => new Promise<Blob>\(\(resolve, reject\) => canvas\.toBlob\(/)
  assert.match(make, /context\.createMediaElementSource\(video\)\.connect\(sound\)\n/, 'to the recording only, not to the speakers')
  assert.doesNotMatch(make, /context\.destination/)
})

test('#545 the composer: one pick, videos made one at a time in order, «게시» waits until every video is made', () => {
  const section = readFileSync('src/renderer/src/channels/channel-post-box.tsx', 'utf8')
  assert.match(section, /const files = await read\(maxPostPhotos - before\)/)
  assert.match(section, /making\.current = making\.current\.then\(async \(\) => \{/)
  assert.match(section, /for \(const item of prepared\) if \(item\.kind === 'video'\) makeVideo\(item\.id\)/)
  assert.match(section, /stillMaking = photos\.some\(item => item\.kind === 'video' && !item\.made\)/)
  assert.match(section, /disabled=\{!loaded \|\| sending \|\| picking \|\| stillMaking \|\|/)
  assert.match(section, /if \(onItsWay\.current \|\| !loaded \|\| pickingRef\.current \|\| items\.some\(item => item\.kind === 'video' && !item\.made\) \|\|/)
  assert.match(section, /if \(item\.kind === 'video' && !next\.some\(each => each\.id === item\.id\)\) \{\n\s+item\.stop\.abort\(\)/, 'taken out: stops being made')
  assert.match(section, /updateVideo\(id, each => \(\{ \.\.\.each, url: done\.posterURL, progress: 1, made: done \}\)\)\n\s+void window\.morse\.releaseChannelPostVideo\(accountUid, item\.source\)/, 'the picked file is let go once made')
  const step = readFileSync('src/renderer/src/channels/channel-post-media-step.tsx', 'utf8')
  assert.match(step, /\{item\.video && <PostVideoMark progress=\{item\.video\.progress\} large cut=\{!!item\.video\.window && !item\.video\.window\.chosen\} \/>\}/)
})
