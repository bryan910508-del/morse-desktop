import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { postVideoCodecsOk, postVideoSeconds, postVideoSize } from '../../src/main/media/post-video-size'

// Review 12-22 23:5x ①: the made video's drawing and its minute's end hung on requestVideoFrameCallback alone. With the
// window covered or minimised the page is hidden and that callback stops: the picture froze, the player went on past the
// minute, the recording went on with it — and the post said 60 s for a recording longer than that, which main took on the
// window's word. Main now measures the MP4 itself (each track's fragments: tfdt + the sample durations, over its media
// timescale) and refuses one over a minute and a half second; the window pauses the player and the recorder while hidden.

const box = (type: string, ...parts: Uint8Array[]): Uint8Array => {
  const size = 8 + parts.reduce((sum, part) => sum + part.length, 0), out = new Uint8Array(size)
  new DataView(out.buffer).setUint32(0, size); out.set(new TextEncoder().encode(type), 4)
  let at = 8; for (const part of parts) { out.set(part, at); at += part.length }
  return out
}
const u32 = (...values: number[]): Uint8Array => { const out = new Uint8Array(values.length * 4), view = new DataView(out.buffer); values.forEach((value, index) => view.setUint32(index * 4, value >>> 0)); return out }
const ascii = (text: string): Uint8Array => new TextEncoder().encode(text)
const matrix = u32(0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000)
const entry = (codec: string) => box('stbl', box('stsd', u32(0, 1), box(codec, new Uint8Array(8))))
const trak = (id: number, kind: 'vide' | 'soun', timescale: number, codec = kind === 'vide' ? 'avc1' : 'mp4a') => box('trak',
  box('tkhd', u32(3, 0, 0, id, 0, 0, 0, 0, 0, 0), matrix, u32(kind === 'vide' ? 1280 << 16 : 0, kind === 'vide' ? 720 << 16 : 0)),
  box('mdia', box('mdhd', u32(0, 0, 0, timescale, 0, 0x55c40000)), box('hdlr', u32(0, 0), ascii(kind), u32(0, 0, 0), ascii('x\0')), box('minf', entry(codec))))
// As MediaRecorder writes «video/mp4;codecs=avc1,mp4a.40.2» with a one-second timeslice: a moof per second, each with a
// video run (30 frames of 3000 at 90 kHz) and an audio run (47 frames of 1024 at 48 kHz), tfdt the time so far.
function recording(seconds: number, video = 'avc1', sound = 'mp4a'): Uint8Array {
  const moov = box('moov', box('mvhd', u32(0, 0, 0, 1000, 0)), trak(1, 'vide', 90000, video), trak(2, 'soun', 48000, sound), box('mvex', box('trex', u32(0, 1, 1, 0, 0, 0)), box('trex', u32(0, 2, 1, 0, 0, 0))))
  const parts = [box('ftyp', ascii('isom'), u32(0), ascii('isomiso2avc1mp41')), moov]
  let audio = 0
  for (let second = 0; second < seconds; second++) {
    const frames = Math.round((second + 1) * 48000 / 1024) - Math.round(second * 48000 / 1024)
    const traf = (id: number, base: number, count: number, duration: number) => box('traf', box('tfhd', u32(0x20000, id)), box('tfdt', u32(0, base)),
      box('trun', u32(0x300, count), u32(...Array.from({ length: count }, () => [duration, 10]).flat())))
    parts.push(box('moof', box('mfhd', u32(0, second + 1)), traf(1, second * 90000, 30, 3000), traf(2, audio * 1024, frames, 1024)), box('mdat', new Uint8Array(30 * 10 + frames * 10)))
    audio += frames
  }
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let at = 0; for (const part of parts) { out.set(part, at); at += part.length }
  return out
}

test('the length is read from the MP4: the longest track\'s fragments over its timescale', () => {
  // The audio track ends on its last 1024-sample frame, a few milliseconds past the second.
  assert.ok(Math.abs(postVideoSeconds(recording(3)) - 3) < .02, String(postVideoSeconds(recording(3))))
  assert.ok(Math.abs(postVideoSeconds(recording(64)) - 64) < .02)
  assert.deepEqual(postVideoSize(recording(3)), { width: 1280, height: 720 })
})

test('main refuses a post video longer than a minute and a half second, whatever length the window gave', () => {
  const creation = readFileSync('src/main/accounts/channel-post-creation.ts', 'utf8')
  assert.match(creation, /const size = postVideoSize\(part\.bytes\), seconds = postVideoSeconds\(part\.bytes\), poster = backgroundImageInfo\(part\.poster, true\)\n\s+if \(!postVideoCodecsOk\(part\.bytes\) \|\| seconds > maxPostVideoSeconds \+ \.5 \|\| Math\.abs\(seconds - part\.duration\) > 1\) throw new Error\(tr\('게시할 영상을 다시 준비해 주세요\.'\)\)/)
})

test('the window pauses the player and the recorder while it is hidden, and ends the minute on the player\'s own clock', () => {
  const maker = readFileSync('src/renderer/src/channels/channel-post-video.ts', 'utf8')
  assert.match(maker, /const away = \(\): void => \{\n\s+if \(document\.visibilityState === 'hidden'\) \{ video\.pause\(\); if \(recorder!\.state === 'recording'\) recorder!\.pause\(\) \}/)
  assert.match(maker, /document\.addEventListener\('visibilitychange', away\)/)
  assert.match(maker, /video\.addEventListener\('timeupdate', \(\) => \{ if \(video\.currentTime >= end\) \{ video\.pause\(\); finish\(\) \} \}\)/)
})

// Review 12-22 23:5x ⑥: the window's last choice was a bare «video/mp4», which may record VP9 and Opus in MP4 — a post the
// other apps' players need not take. The window offers H.264 + AAC only, and main takes only those sample entries.
test('a post video is H.264 with AAC: VP9 or Opus in MP4 is refused', () => {
  assert.equal(postVideoCodecsOk(recording(3)), true)
  assert.equal(postVideoCodecsOk(recording(3, 'avc3')), true)
  assert.equal(postVideoCodecsOk(recording(3, 'vp09')), false)
  assert.equal(postVideoCodecsOk(recording(3, 'avc1', 'Opus')), false)
  const creation = readFileSync('src/main/accounts/channel-post-creation.ts', 'utf8')
  assert.match(creation, /if \(!postVideoCodecsOk\(part\.bytes\) \|\| seconds > maxPostVideoSeconds \+ \.5/)
  assert.match(readFileSync('src/renderer/src/channels/channel-post-video.ts', 'utf8'), /const types = \['video\/mp4;codecs=avc1,mp4a\.40\.2', 'video\/mp4;codecs=avc1\.42E01E,mp4a\.40\.2'\]\n/)
})
