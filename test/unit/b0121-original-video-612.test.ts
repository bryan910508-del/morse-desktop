import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { postVideoAsPicked, postVideoSize } from '../../src/main/media/post-video-size'
import { ChannelPostVideoInputs } from '../../src/main/platform/channel-post-video-inputs'
import { postJPEG } from '../../src/renderer/src/photos/jpeg-metadata'
import { maxPostPhotoBytes, maxPostPhotoEdge, maxPostVideoEdge, postPhotoList } from '../../src/shared/channel-post-photo'

// #612 (the user 12-23 20:16: «데스크탑에서는 영상이나 사진이 뿌옇게 보인다»): a post's picture went up at 1024 px as JPEG 0.7 and a
// video was always recorded anew at 720p and 2.5 Mbit/s, though what was picked was a fine 1080×1920 MP4 every phone plays.
// Now a video that can go as it is goes as it is (Telegram Desktop sends a picked video's own file), less its place, moment and
// device (#563); only what cannot is made anew. Pictures and a video's first picture: 1920 px, 0.85.
const u32 = (...values: number[]) => { const out = Buffer.alloc(values.length * 4); values.forEach((value, index) => out.writeUInt32BE(value >>> 0, index * 4)); return out }
const box = (type: string, ...parts: (Buffer | string)[]) => { const body = Buffer.concat(parts.map(part => typeof part === 'string' ? Buffer.from(part, 'latin1') : part)); return Buffer.concat([u32(body.length + 8), Buffer.from(type, 'latin1'), body]) }
interface Shape { width?: number; height?: number; turned?: boolean; seconds?: number; shown?: number; codec?: string; profile?: number; level?: number; brand?: string; sound?: string | null; other?: string; coded?: [number, number] }
function clip({ width = 1080, height = 1920, turned = false, seconds = 11, shown = seconds, codec = 'avc1', profile = 100, level = 40, brand = 'mp42', sound = 'mp4a', other, coded = [width, height] }: Shape = {}): Buffer {
  const matrix = turned ? u32(0, 0x10000, 0, -0x10000, 0, 0, 0, 0, 0x40000000) : u32(0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000)
  const size = Buffer.alloc(4); size.writeUInt16BE(coded[0], 0); size.writeUInt16BE(coded[1], 2)
  const picture = box(codec, Buffer.alloc(24), size, Buffer.alloc(50), box('avcC', Buffer.from([1, profile, 0, level, 0xff, 0xe0, 0])))
  const track = (kind: string, id: number, entry: Buffer, w = 0, h = 0) => box('trak', box('tkhd', u32(3, 0x11223344, 0x11223344, id, 0, 0, 0, 0, 0, 0), matrix, u32(w * 65536, h * 65536)),
    box('mdia', box('mdhd', u32(0, 0, 0, 1000, seconds * 1000, 0)), box('hdlr', u32(0, 0), kind, Buffer.alloc(13)), box('minf', box('stbl', box('stsd', u32(0, 1), entry), // The seven bytes are the picture's own; the other tracks hold none.
      ...(kind === 'vide' ? [box('stsz', u32(0, 7, 1)), box('stsc', u32(0, 1, 1, 1, 1)), box('stco', u32(0, 1, 28))] : [box('stsz', u32(0, 0, 0)), box('stsc', u32(0, 0)), box('stco', u32(0, 0))])))))
  return Buffer.concat([box('ftyp', brand, u32(0), brand), box('mdat', 'SAMPLES'), box('moov', box('mvhd', u32(0, 0, 0, 1000, shown * 1000), Buffer.alloc(80)), track('vide', 1, picture, width, height),
    ...(sound ? [track('soun', 2, box(sound, Buffer.alloc(28)))] : []), ...(other ? [track(other, 3, box('text', Buffer.alloc(8)))] : []), box('udta', box('loci', '+12.3456+065.4321/')))])
}

test('#612 a video every phone plays goes as it was picked; anything else is made anew', () => {
  assert.deepEqual(postVideoAsPicked(clip()), { width: 1080, height: 1920, duration: 11 })
  assert.deepEqual(postVideoAsPicked(clip({ sound: null })), { width: 1080, height: 1920, duration: 11 })
  assert.deepEqual(postVideoAsPicked(clip({ width: 640, height: 360, profile: 66, level: 30 })), { width: 640, height: 360, duration: 11 })
  const anew: [string, Shape][] = [['HEVC', { codec: 'hvc1' }], ['10-bit H.264', { profile: 110 }], ['4:2:2 H.264', { profile: 122 }], ['past level 5.1', { level: 52 }], ['4K', { width: 2160, height: 3840 }],
    ['4K samples shown small', { coded: [2160, 3840] }], ['over a minute', { seconds: 61 }], ['Opus', { sound: 'Opus' }], ['a MOV', { brand: 'qt  ' }],
    // Cut in QuickTime or Photos: the file still holds what was cut away.
    ['a cut that kept the rest', { seconds: 30, shown: 11 }],
    // A drone's subtitles say the place second by second.
    ['subtitles', { other: 'text' }]]
  for (const [name, shape] of anew) assert.equal(postVideoAsPicked(clip(shape)), null, name)
  for (const cut of [0, 7, 40, 200]) assert.equal(postVideoAsPicked(clip().subarray(0, cut)), null, `cut at ${cut}`)
})

test('#612 a phone\'s upright video is measured upright: its picture is turned by the track, not written turned', () => {
  assert.deepEqual(postVideoSize(clip({ width: 1920, height: 1080, turned: true })), { width: 1080, height: 1920 })
  assert.deepEqual(postVideoAsPicked(clip({ width: 1920, height: 1080, turned: true })), { width: 1080, height: 1920, duration: 11 })
})

test('#612 the picked file is read for its own account, unchanged since, without its place; too large or unfit answers nothing', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'morse-612-')), path = join(folder, 'v.mp4'), inputs = new ChannelPostVideoInputs()
  const owner = { key: 'a', validate: () => {} }, other = { key: 'b', validate: () => {} }
  try {
    const source = clip(); writeFileSync(path, source)
    const picked = await inputs.add(owner, path), kept = await inputs.original(owner, picked.id)
    assert.equal(kept!.video.byteLength, source.length); assert.deepEqual([kept!.width, kept!.height, kept!.duration], [1080, 1920, 11])
    assert.ok(source.includes('+12.3456') && !Buffer.from(kept!.video).includes('+12.3456')); assert.ok(Buffer.from(kept!.video).includes('SAMPLES'))
    assert.deepEqual(readFileSync(path), source, 'the person\'s own file stays as it is')
    await assert.rejects(inputs.original(other, picked.id))
    utimesSync(path, new Date(), new Date(Date.now() - 60_000)); await assert.rejects(inputs.original(owner, picked.id), 'changed since it was picked')
    writeFileSync(path, clip({ codec: 'hvc1' })); assert.equal(await inputs.original(owner, (await inputs.add(owner, path)).id), null)
    writeFileSync(path, Buffer.concat([clip(), Buffer.alloc(50 * 1024 * 1024)])); assert.equal(await inputs.original(owner, (await inputs.add(owner, path)).id), null)
  } finally { inputs.releaseAll(); rmSync(folder, { recursive: true, force: true }) }
})

test('#612 a post takes 1920 px; the composer asks for the file as picked before it makes one', () => {
  assert.equal(maxPostPhotoEdge, 1920); assert.equal(maxPostVideoEdge, 1920)
  const hash = { sha256: 'a'.repeat(64), md5: `${'A'.repeat(22)}==`, size: 4096 }, id = (digit: string) => `${digit.repeat(8)}-${digit.repeat(4)}-4${digit.repeat(3)}-8${digit.repeat(3)}-${digit.repeat(12)}`
  const entry = (width: number, height: number) => ({ ...hash, id: id('1'), kind: 'video', width, height, duration: 11, poster: { ...hash, id: id('2'), width: 1080, height: 1920 } })
  assert.equal(postPhotoList([entry(1080, 1920)]).length, 1); assert.throws(() => postPhotoList([entry(1080, 1921)]))
  const read = (file: string) => readFileSync(file, 'utf8'), section = read('src/renderer/src/channels/channel-post-box.tsx'), make = read('src/renderer/src/channels/channel-post-video.ts')
  assert.match(section, /const kept = item\.window \? null : await window\.morse\.originalChannelPostVideo\(accountUid, item\.source\)/)
  assert.match(section, /made = kept \? await originalPostVideo\(url, kept\.video, item\.stop\.signal\) : await makePostVideo\(/)
  assert.match(make, /edge = madePostVideoEdge/, 'what is made anew stays 720p')
  assert.match(make, /return postJPEG\(/); assert.match(read('src/renderer/src/photos/channel-post-photo-worker.ts'), /postPhotoQualities/)
  assert.match(read('src/main/index.ts'), /handle\('original-channel-post-video', \(uid, id\) => \{\n\s+if \(screenLocked\)/)
  assert.match(read('src/preload/index.ts'), /originalChannelPostVideo: \(uid, id\) => ipcRenderer\.invoke\('morse:original-channel-post-video', uid, id\)/)
})

test('#612 a picture is written at 0.85, and lower only when that is over the limit', async () => {
  const asked: number[] = [], jpeg = (length: number) => new Blob([Uint8Array.from([0xff, 0xd8, 0xff, 0xe2, 0, 4, 1, 2, 0xff, 0xda]), new Uint8Array(length)])
  const small = await postJPEG(async quality => { asked.push(quality); return jpeg(1000) })
  assert.deepEqual(asked, [.85]); assert.equal(small.size, 1004, 'the colour profile (6 bytes here) is dropped')
  asked.length = 0
  const fitted = await postJPEG(async quality => { asked.push(quality); return jpeg(quality > .8 ? maxPostPhotoBytes : 1000) })
  assert.deepEqual(asked, [.85, .7]); assert.ok(fitted.size <= maxPostPhotoBytes)
})
