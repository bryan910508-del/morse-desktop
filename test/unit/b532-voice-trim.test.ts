import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { readAacVoice, trimAacVoice } from '../../src/shared/aac-trim'
import { canTrimVoice, minTrimSeconds, moveTrimHandle, trimmedWhole, voicePeaks } from '../../src/renderer/src/history/voice-trim'
import { forwardMediaFormat } from '../../src/main/media/forward-media-format'

// #532 (the user 12-22 04:3x; review 12-22 23:3x «지금 (가) 로 시작»): a stopped recording can be cut at both ends before it
// is sent, as tdesktop's ListenWrap (history_view_voice_record_bar.cpp: TrimLeft / TrimRight handles, applyTrimBeforeSend →
// Media::TrimAudioToRange). The recording is AAC in fragmented MP4 (MediaRecorder); the cut is made on AAC frame
// boundaries without encoding again: the frames of the range, one frame before it that the decoder needs to rebuild the
// first one (AAC frames overlap), and an edit list that skips that frame — so the start has no click — in a plain M4A
// with its index before its data.

const box = (type: string, ...parts: Uint8Array[]): Uint8Array => {
  const size = 8 + parts.reduce((sum, part) => sum + part.length, 0), out = new Uint8Array(size), view = new DataView(out.buffer)
  view.setUint32(0, size); out.set(new TextEncoder().encode(type), 4)
  let at = 8; for (const part of parts) { out.set(part, at); at += part.length }
  return out
}
const u32 = (...values: number[]): Uint8Array => { const out = new Uint8Array(values.length * 4), view = new DataView(out.buffer); values.forEach((value, index) => view.setUint32(index * 4, value)); return out }
const ascii = (text: string): Uint8Array => new TextEncoder().encode(text)
const frameSize = (index: number): number => 100 + index % 7
// As Chromium's MediaRecorder writes «audio/mp4;codecs=mp4a.40.2» (dumped 12-22 23:3x): ftyp, moov with an empty sample table
// and mvex, then moof (tfhd default-base-is-moof, trun with data offset, durations and sizes) and mdat.
function recording(frames: number, timescale = 48000, duration = (_index: number) => 1024): Uint8Array {
  const esds = box('esds', u32(0), new Uint8Array([3, 25, 0, 1, 0, 4, 17, 64, 21, 0, 0, 0, 0, 0, 250, 0, 0, 0, 0, 0, 5, 2, 17, 144, 6, 1, 2]))
  const mp4a = box('mp4a', new Uint8Array(6), new Uint8Array([0, 1]), new Uint8Array(8), new Uint8Array([0, 1, 0, 16, 0, 0, 0, 0]), u32(timescale << 16 >>> 0), esds)
  const stbl = box('stbl', box('stsd', u32(0, 1), mp4a), box('stts', u32(0, 0)), box('stsc', u32(0, 0)), box('stsz', u32(0, 0, 0)), box('stco', u32(0, 0)))
  const minf = box('minf', box('smhd', u32(0, 0)), box('dinf', box('dref', u32(0, 1), box('url ', u32(1)))), stbl)
  const mdia = box('mdia', box('mdhd', u32(0, 0, 0, timescale, 0, 0x55c40000)), box('hdlr', u32(0, 0), ascii('soun'), u32(0, 0, 0), ascii('SoundHandler\0')), minf)
  const moov = box('moov', box('mvhd', u32(0, 0, 0, 1000, 0, 0x10000, 0x1000000, 0, 0, 0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000, 0, 0, 0, 0, 0, 0, 2)),
    box('trak', box('tkhd', u32(3, 0, 0, 1, 0, 0, 0, 0, 0, 0x1000000, 0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000, 0, 0)), mdia),
    box('mvex', box('trex', u32(0, 1, 1, 0, 0, 0))))
  const data = new Uint8Array(Array.from({ length: frames }, (_, index) => frameSize(index)).reduce((a, b) => a + b, 0))
  let at = 0; for (let index = 0; index < frames; index++) { data.fill(index & 0xff, at, at + frameSize(index)); at += frameSize(index) }
  const entries = Array.from({ length: frames }, (_, index) => [duration(index), frameSize(index)]).flat()
  const traf = (offset: number) => box('traf', box('tfhd', u32(0x20020, 1, 0x2000000)), box('tfdt', u32(0, 0)), box('trun', u32(0x301, frames, offset), u32(...entries)))
  const moofSize = box('moof', box('mfhd', u32(0, 1)), traf(0)).length
  const moof = box('moof', box('mfhd', u32(0, 1)), traf(moofSize + 8))
  const ftyp = box('ftyp', ascii('isom'), u32(0), ascii('isomiso2mp41'))
  const parts = [ftyp, moov, moof, box('mdat', data)], out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  at = 0; for (const part of parts) { out.set(part, at); at += part.length }
  return out
}
const firstByte = (bytes: Uint8Array, frame: { offset: number }): number => bytes[frame.offset]!

test('#532 a recording is read frame by frame, as MediaRecorder writes it', () => {
  const voice = readAacVoice(recording(200))
  assert.equal(voice.timescale, 48000); assert.equal(voice.frames.length, 200); assert.equal(voice.skip, 0)
  assert.equal(voice.frames[57]!.size, frameSize(57)); assert.equal(firstByte(recording(200), voice.frames[57]!), 57)
  assert.equal(voice.duration, 200 * 1024 / 48000)
})

test('#532 the cut keeps whole frames, two before the range for the decoder, skipped by an edit list', () => {
  const source = recording(200), cut = trimAacVoice(source, 1, 3)
  // 1 s ≈ frame 47 (+64, where 2112 lands), 3 s = 140.625 → 141: frames 47–140, and 45, 46 before them.
  assert.deepEqual([cut.from, cut.to], [(47 * 1024 + 64) / 48000, 141 * 1024 / 48000])
  assert.equal(cut.duration, (96 * 1024 - 2112) / 48000)
  const voice = readAacVoice(cut.bytes)
  assert.equal(voice.frames.length, 96); assert.equal(voice.skip, 2112)
  assert.deepEqual(voice.frames.map(frame => firstByte(cut.bytes, frame)), Array.from({ length: 96 }, (_, index) => 45 + index))
  assert.deepEqual(voice.frames.map(frame => frame.size), Array.from({ length: 96 }, (_, index) => frameSize(45 + index)))
  assert.equal(voice.duration, cut.duration, 'what plays is the range, not the frame before it')
  // A plain M4A, its index before its data, that the send path takes as a voice.
  assert.equal(new TextDecoder().decode(cut.bytes.subarray(4, 12)), 'ftypM4A ')
  const order = [...new TextDecoder('latin1').decode(cut.bytes).matchAll(/moov|mdat|moof/g)].map(match => match[0])
  assert.deepEqual(order.slice(0, 2), ['moov', 'mdat']); assert.equal(order.includes('moof'), false)
  assert.equal(forwardMediaFormat('voice', Buffer.from(cut.bytes)).extension, 'm4a')
})

test('#532 an AAC frame is 1024 samples: the cut writes that, where the recorder wrote 1023 or 1024 from its clock', () => {
  // Dumped 12-22 23:4x: Chromium's trun has 1023 (128 frames), 1024 (64) and one 1008, while each AAC-LC frame decodes to 1024.
  const cut = trimAacVoice(recording(200, 48000, index => index % 3 ? 1023 : 1024), 1, 3)
  const voice = readAacVoice(cut.bytes)
  assert.deepEqual([...new Set(voice.frames.map(frame => frame.duration))], [1024]); assert.equal(voice.skip, 2112)
  assert.equal(cut.duration, (voice.frames.length * 1024 - 2112) / 48000, 'the length shown is what decodes')
})

test('#532 from the start no frame comes before it and 2112 is skipped there too; a cut of a cut counts from what plays', () => {
  const head = trimAacVoice(recording(200), 0, 2)
  const voice = readAacVoice(head.bytes)
  assert.equal(voice.skip, 2112); assert.equal(voice.frames.length, 94); assert.equal(firstByte(head.bytes, voice.frames[0]!), 0)
  assert.equal(head.from, 2112 / 48000); assert.equal(head.duration, (94 * 1024 - 2112) / 48000)
  const again = trimAacVoice(trimAacVoice(recording(200), 1, 3).bytes, .5, 1.6)
  // The first cut's frames are the source's 45–140, playing from its frame 2 + 64. 0.5 s into what plays = 2112 + 24000:
  // its frame 25 + 64 (25.44 → 25), kept from its frame 23 = the source's 68; 1.6 s = its boundary 77 (77.06).
  const twice = readAacVoice(again.bytes)
  assert.equal(firstByte(again.bytes, twice.frames[0]!), 45 + 23); assert.equal(twice.skip, 2112)
  assert.equal(twice.frames.length, 77 - 23); assert.equal(again.duration, ((77 - 23) * 1024 - 2112) / 48000)
})

test('#532 a range under a second, or bytes that are not such a recording, are refused; the end is held to the recording', () => {
  assert.throws(() => trimAacVoice(recording(200), 1, 1.5))
  assert.throws(() => trimAacVoice(new Uint8Array(64), 0, 2))
  assert.throws(() => trimAacVoice(recording(200), Number.NaN, 2))
  assert.equal(trimAacVoice(recording(200), 2, 99).to, 200 * 1024 / 48000)
})

test('#532 the handles: offered from two seconds, never closer than a second, within the recording', () => {
  assert.equal(minTrimSeconds, 1)
  assert.equal(canTrimVoice(1.9), false); assert.equal(canTrimVoice(2), true)
  const whole = { from: 0, to: 10 }
  assert.deepEqual(moveTrimHandle(whole, 'from', 4, 10), { from: 4, to: 10 })
  assert.deepEqual(moveTrimHandle({ from: 4, to: 6 }, 'from', 5.5, 10), { from: 5, to: 6 }, 'a second at least')
  assert.deepEqual(moveTrimHandle({ from: 4, to: 6 }, 'to', 4.2, 10), { from: 4, to: 5 })
  assert.deepEqual(moveTrimHandle(whole, 'to', 12, 10), { from: 0, to: 10 }); assert.deepEqual(moveTrimHandle(whole, 'from', -1, 10), whole)
  assert.equal(trimmedWhole(whole, 10), true); assert.equal(trimmedWhole({ from: 0.2, to: 10 }, 10), false)
  // Bars of the loudest sample in each slice, the loudest bar 1.
  assert.deepEqual(voicePeaks(Float32Array.from([0, .1, -.2, .05, .4, -.4, 0, .1]), 4), [.25, .5, 1, .25])
})

test('#532 the preview cuts in the main process before it is sent or kept, and plays only the range', () => {
  const captures = readFileSync('src/main/platform/voice-captures.ts', 'utf8')
  assert.match(captures, /trim\(target:VoiceCaptureTarget,sha256:string,from:number,to:number\):\{capture:VoiceCapturePreview;duration:number\}/)
  assert.match(captures, /try\{cut=trimAacVoice\(current\.bytes,from,to\)\}catch\{throw new Error\(tr\('자를 구간을 다시 골라 주세요\.'\)\)\}/)
  const main = readFileSync('src/main/index.ts', 'utf8')
  assert.match(main, /handle\('trim-voice-capture',\(uid,raw,sha256,from,to\)=>\{const account=accounts\.requireActive\(identifier\(uid\)\),target=voiceCaptureTarget\(raw\);account\.voiceCaptureAccess\(target\.chatId\);/)
  assert.match(readFileSync('src/preload/index.ts', 'utf8'), /trimVoiceCapture:\(uid,target,sha256,from,to\)=>ipcRenderer\.invoke\('morse:trim-voice-capture',uid,target,sha256,from,to\)/)
  const bar = readFileSync('src/renderer/src/history/voice-record.tsx', 'utf8')
  assert.match(bar, /async function cut\(capture: VoiceCapturePreview, duration: number\): Promise<\{ capture: VoiceCapturePreview; duration: number \} \| null>/)
  assert.match(bar, /const kept = await cut\(capture, duration\); if \(!kept\)/)
  assert.match(bar, /const kept = await cut\(preview\.capture, preview\.duration\); if \(!kept\) return/)
  assert.match(bar, /<VoiceTrimWave /)
  assert.match(bar, /usePreviewAudio\(preview\?\.capture\.url \?\? null, range\)/)
})

// Review 12-23 (iOS played sample-532.m4a in AVFoundation: 2.388 s, not 2.41): Apple skips AAC's usual priming, 2112
// samples, not the edit list's 1024, so on an iPhone a cut began 1088 samples (23 ms) later and its length read 0.02 s
// short. A cut now keeps two frames before its range and skips 2112 in the edit list: Apple, Chromium and ExoPlayer all
// start at the same sample, 64 after the frame boundary, and every one of them reads the same length.
test('a cut skips 2112 samples, the priming Apple assumes, so every player starts at the same place', () => {
  for (const [from, to] of [[1, 3], [0, 2], [.01, 1.5]] as const) {
    const cut = trimAacVoice(recording(200), from, to), voice = readAacVoice(cut.bytes)
    assert.equal(voice.skip, 2112, `${from}–${to}`)
    assert.equal(voice.duration, cut.duration, `${from}–${to}: the length is what plays after 2112`)
    assert.equal(voice.frames.reduce((sum, frame) => sum + frame.duration, 0) - 2112, Math.round(cut.duration * 48000))
  }
  const middle = trimAacVoice(recording(200), 1, 3), voice = readAacVoice(middle.bytes)
  // 1 s = frame 47's boundary; two frames before it are kept (45, 46), so 2112 lands 64 samples past frame 47's start.
  assert.equal(firstByte(middle.bytes, voice.frames[0]!), 45)
  assert.equal(middle.from, (47 * 1024 + 64) / 48000); assert.equal(middle.to, 141 * 1024 / 48000)
  const again = readAacVoice(trimAacVoice(middle.bytes, 0, 1.2).bytes)
  assert.equal(again.skip, 2112, 'a cut of a cut skips the same')
})
