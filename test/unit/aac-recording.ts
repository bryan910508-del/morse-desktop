// A voice as the window records it: AAC in fragmented MP4, made frame by frame (b532, b0315-lock-keeps-854).
export const box = (type: string, ...parts: Uint8Array[]): Uint8Array => {
  const size = 8 + parts.reduce((sum, part) => sum + part.length, 0), out = new Uint8Array(size), view = new DataView(out.buffer)
  view.setUint32(0, size); out.set(new TextEncoder().encode(type), 4)
  let at = 8; for (const part of parts) { out.set(part, at); at += part.length }
  return out
}
export const u32 = (...values: number[]): Uint8Array => { const out = new Uint8Array(values.length * 4), view = new DataView(out.buffer); values.forEach((value, index) => view.setUint32(index * 4, value)); return out }
export const ascii = (text: string): Uint8Array => new TextEncoder().encode(text)
export const frameSize = (index: number): number => 100 + index % 7
// As Chromium's MediaRecorder writes «audio/mp4;codecs=mp4a.40.2» (dumped 12-22 23:3x): ftyp, moov with an empty sample table
// and mvex, then moof (tfhd default-base-is-moof, trun with data offset, durations and sizes) and mdat.
export function recording(frames: number, timescale = 48000, duration = (_index: number) => 1024): Uint8Array {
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
