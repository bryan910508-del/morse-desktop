// #532 (tdesktop ListenWrap → applyTrimBeforeSend → Media::TrimAudioToRange): a voice recording cut to a range before it is
// sent, without encoding it again. The recording is AAC in MP4 — fragmented as MediaRecorder writes it, or plain as this
// file writes it. The cut keeps whole AAC frames: those of the range, and the one before it, which the decoder needs to
// rebuild the range's first frame (each AAC frame overlaps the one before), skipped by an edit list so the start has no
// click. The result is a plain M4A with its index (moov) before its data, which every player reads from the first bytes.

export interface AacFrame { offset: number; size: number; duration: number }
export interface AacVoice { timescale: number; stsd: Uint8Array; frames: AacFrame[]; skip: number; duration: number }
export interface AacCut { bytes: Uint8Array; from: number; to: number; duration: number }

const maxFrames = 20000
const refuse = (): never => { throw new Error('Unsupported voice recording') }
interface Box { type: string; start: number; body: number; end: number }
function boxes(bytes: Uint8Array, start: number, end: number): Box[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), out: Box[] = []
  for (let at = start; at < end;) {
    if (at + 8 > end) refuse()
    let size = view.getUint32(at), body = at + 8
    if (size === 1) { if (at + 16 > end) refuse(); size = Number(view.getBigUint64(at + 8)); body = at + 16 } else if (size === 0) size = end - at
    if (size < body - at || at + size > end) refuse()
    out.push({ type: String.fromCharCode(bytes[at + 4]!, bytes[at + 5]!, bytes[at + 6]!, bytes[at + 7]!), start: at, body, end: at + size })
    at += size
  }
  return out
}
const child = (bytes: Uint8Array, parent: Box | undefined, type: string): Box | undefined => parent && boxes(bytes, parent.body, parent.end).find(box => box.type === type)
const children = (bytes: Uint8Array, parent: Box, type: string): Box[] => boxes(bytes, parent.body, parent.end).filter(box => box.type === type)

export function readAacVoice(input: Uint8Array): AacVoice {
  const bytes = input, view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const u32 = (at: number): number => { if (at + 4 > bytes.length) refuse(); return view.getUint32(at) }
  const u64 = (at: number): number => { if (at + 8 > bytes.length) refuse(); return Number(view.getBigUint64(at)) }
  const top = boxes(bytes, 0, bytes.length)
  if (top[0]?.type !== 'ftyp') refuse()
  const moov = top.find(box => box.type === 'moov') ?? refuse()
  const traks = children(bytes, moov, 'trak')
  if (traks.length !== 1) refuse()
  const trak = traks[0]!, mdia = child(bytes, trak, 'mdia'), stbl = child(bytes, child(bytes, mdia, 'minf'), 'stbl')
  const hdlr = child(bytes, mdia, 'hdlr') ?? refuse(), mdhd = child(bytes, mdia, 'mdhd') ?? refuse(), stsd = child(bytes, stbl, 'stsd') ?? refuse()
  if (String.fromCharCode(...bytes.subarray(hdlr.body + 8, hdlr.body + 12)) !== 'soun') refuse()
  const timescale = u32(mdhd.body + (bytes[mdhd.body] === 1 ? 20 : 12))
  if (!timescale) refuse()
  // The one sample entry, AAC.
  if (u32(stsd.body + 4) !== 1 || String.fromCharCode(...bytes.subarray(stsd.body + 12, stsd.body + 16)) !== 'mp4a') refuse()
  const frames: AacFrame[] = []
  const add = (offset: number, size: number, duration: number): void => {
    if (!size || !duration || offset < 0 || offset + size > bytes.length || frames.length >= maxFrames) refuse()
    frames.push({ offset, size, duration })
  }
  // A plain file: the sample table.
  const stsz = child(bytes, stbl, 'stsz'), stts = child(bytes, stbl, 'stts'), stsc = child(bytes, stbl, 'stsc'), stco = child(bytes, stbl, 'stco') ?? child(bytes, stbl, 'co64')
  const count = stsz ? u32(stsz.body + 8) : 0
  if (stsz && count) {
    if (!stts || !stsc || !stco || count > maxFrames) return refuse()
    const fixed = u32(stsz.body + 4), sizes = Array.from({ length: count }, (_, index) => fixed || u32(stsz.body + 12 + index * 4))
    const durations: number[] = []
    for (let entry = 0, entries = u32(stts.body + 4); entry < entries; entry++) {
      const run = u32(stts.body + 8 + entry * 8), delta = u32(stts.body + 12 + entry * 8)
      if (durations.length + run > count) refuse()
      for (let index = 0; index < run; index++) durations.push(delta)
    }
    if (durations.length !== count) refuse()
    const chunks = u32(stco.body + 4), wide = stco.type === 'co64', offsets = Array.from({ length: chunks }, (_, index) => wide ? u64(stco.body + 8 + index * 8) : u32(stco.body + 8 + index * 4))
    const runs = Array.from({ length: u32(stsc.body + 4) }, (_, index) => ({ first: u32(stsc.body + 8 + index * 12), samples: u32(stsc.body + 12 + index * 12) }))
    let sample = 0
    for (let chunk = 0; chunk < chunks && sample < count; chunk++) {
      const run = [...runs].reverse().find(item => item.first <= chunk + 1) ?? refuse()
      let at = offsets[chunk]!
      for (let index = 0; index < run.samples && sample < count; index++, sample++) { add(at, sizes[sample]!, durations[sample]!); at += sizes[sample]! }
    }
    if (sample !== count) refuse()
  }
  // A fragmented file: each moof's runs, after the trex defaults.
  const trex = child(bytes, child(bytes, moov, 'mvex'), 'trex')
  const defaults = { duration: trex ? u32(trex.body + 12) : 0, size: trex ? u32(trex.body + 16) : 0 }
  for (const moof of top.filter(box => box.type === 'moof')) {
    for (const traf of children(bytes, moof, 'traf')) {
      const tfhd = child(bytes, traf, 'tfhd') ?? refuse(), flags = u32(tfhd.body) & 0xffffff
      let at = tfhd.body + 8, base = moof.start
      if (flags & 0x1) { base = u64(at); at += 8 }
      if (flags & 0x2) at += 4
      const duration = flags & 0x8 ? u32(at) : defaults.duration; if (flags & 0x8) at += 4
      const size = flags & 0x10 ? u32(at) : defaults.size
      let next = base
      for (const trun of children(bytes, traf, 'trun')) {
        const run = u32(trun.body) & 0xffffff, samples = u32(trun.body + 4)
        let field = trun.body + 8
        if (run & 0x1) { next = base + (view.getInt32(field)); field += 4 }
        if (run & 0x4) field += 4
        for (let index = 0; index < samples; index++) {
          const sampleDuration = run & 0x100 ? u32(field) : duration; if (run & 0x100) field += 4
          const sampleSize = run & 0x200 ? u32(field) : size; if (run & 0x200) field += 4
          if (run & 0x400) field += 4
          if (run & 0x800) field += 4
          add(next, sampleSize, sampleDuration); next += sampleSize
        }
      }
    }
  }
  if (!frames.length) refuse()
  // What an edit list skips at the start: the frame before a cut.
  const elst = child(bytes, child(bytes, trak, 'edts'), 'elst')
  let skip = 0
  if (elst) {
    if (u32(elst.body + 4) !== 1) refuse()
    skip = bytes[elst.body] === 1 ? u64(elst.body + 16) : u32(elst.body + 12)
  }
  const total = frames.reduce((sum, frame) => sum + frame.duration, 0)
  if (skip >= total) refuse()
  return { timescale, stsd: bytes.slice(stsd.start, stsd.end), frames, skip, duration: (total - skip) / timescale }
}

// The priming Apple's players skip at the head of AAC, whatever the edit list (review 12-23).
const priming = 2112
// The range [from, to] in seconds of what plays, moved to the nearest frame boundaries; at least a second.
export function trimAacVoice(input: Uint8Array, from: number, to: number): AacCut {
  if (!Number.isFinite(from) || !Number.isFinite(to) || from < 0 || to - from < 1 - 1e-9) refuse()
  const voice = readAacVoice(input), starts: number[] = []
  let total = 0
  for (const frame of voice.frames) { starts.push(total); total += frame.duration }
  starts.push(total)
  // Review 12-23: Apple skips AAC's usual priming, 2112 samples, whatever the edit list says (AVFoundation read a cut that
  // skipped 1024 as 23 ms shorter, and began it there). The cut keeps up to two frames before its range — the decoder's
  // preroll — and always skips 2112, so Apple, Chromium and ExoPlayer start at one sample and read one length: 64 samples
  // past the chosen frame's start where two frames come before it, nearer the head of the recording 2112 into it.
  const whole = voice.frames.every(frame => frame.duration >= 960 && frame.duration <= 1088)
  // An AAC-LC frame always decodes to 1024 samples; MediaRecorder's run writes 1023 or 1024 from its clock (dumped 12-22).
  // Where every frame is about that, the cut says 1024, so the edit list and the length match what is decoded.
  const length = (index: number): number => whole ? 1024 : voice.frames[index]!.duration
  const head = (index: number): number => Math.max(0, index - 2)
  const playStart = (index: number): number => {
    let at = starts[head(index)]!, left = priming
    for (let frame = head(index); left > 0 && frame < voice.frames.length; frame++) { const step = Math.min(left, length(frame)); left -= step; at += step * voice.frames[frame]!.duration / length(frame) }
    return at
  }
  const pick = (target: number, ok: (index: number) => boolean, place: (index: number) => number): number => {
    let best = -1
    for (let index = 0; index < starts.length; index++) if (ok(index) && (best < 0 || Math.abs(place(index) - target) < Math.abs(place(best) - target))) best = index
    return best
  }
  const first = pick(voice.skip + from * voice.timescale, index => index < voice.frames.length && playStart(index) >= voice.skip - .5, playStart)
  const end = pick(Math.min(total, voice.skip + to * voice.timescale), index => index > first, index => starts[index]!)
  if (first < 0 || end <= first) refuse()
  const kept = voice.frames.slice(head(first), end).map(frame => whole ? { ...frame, duration: 1024 } : frame)
  const played = kept.reduce((sum, frame) => sum + frame.duration, 0) - priming
  if (played / voice.timescale < .9) refuse()
  return { bytes: writeAacVoice(input, voice, kept, priming, played), from: Math.max(0, playStart(first) - voice.skip) / voice.timescale, to: (starts[end]! - voice.skip) / voice.timescale, duration: played / voice.timescale }
}

function writeAacVoice(source: Uint8Array, voice: AacVoice, frames: AacFrame[], skip: number, length: number): Uint8Array {
  const u32 = (...values: number[]): Uint8Array => { const out = new Uint8Array(values.length * 4), view = new DataView(out.buffer); values.forEach((value, index) => view.setUint32(index * 4, value >>> 0)); return out }
  const ascii = (text: string): Uint8Array => new TextEncoder().encode(text)
  const box = (type: string, ...parts: Uint8Array[]): Uint8Array => {
    const size = 8 + parts.reduce((sum, part) => sum + part.length, 0), out = new Uint8Array(size)
    new DataView(out.buffer).setUint32(0, size); out.set(ascii(type), 4)
    let at = 8; for (const part of parts) { out.set(part, at); at += part.length }
    return out
  }
  const matrix = u32(0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000)
  const total = frames.reduce((sum, frame) => sum + frame.duration, 0), scale = voice.timescale
  const stts: number[] = []
  for (const frame of frames) { if (stts.length && stts[stts.length - 1] === frame.duration) stts[stts.length - 2]!++; else stts.push(1, frame.duration) }
  const sampleTable = (dataAt: number): Uint8Array => box('stbl', voice.stsd, box('stts', u32(0, stts.length / 2, ...stts)), box('stsc', u32(0, 1, 1, frames.length, 1)),
    box('stsz', u32(0, 0, frames.length, ...frames.map(frame => frame.size))), box('stco', u32(0, 1, dataAt)))
  const moov = (dataAt: number): Uint8Array => box('moov',
    box('mvhd', u32(0, 0, 0, scale, length, 0x10000), new Uint8Array([1, 0, 0, 0]), new Uint8Array(8), matrix, new Uint8Array(24), u32(2)),
    box('trak',
      box('tkhd', u32(3, 0, 0, 1, 0, length, 0, 0, 0, 0x1000000), matrix, u32(0, 0)),
      box('edts', box('elst', u32(0, 1, length, skip, 0x10000))),
      box('mdia',
        box('mdhd', u32(0, 0, 0, scale, total, 0x55c40000)),
        box('hdlr', u32(0, 0), ascii('soun'), u32(0, 0, 0), ascii('SoundHandler\0')),
        box('minf', box('smhd', u32(0, 0)), box('dinf', box('dref', u32(0, 1), box('url ', u32(1)))), sampleTable(dataAt)))))
  const ftyp = box('ftyp', ascii('M4A '), u32(0x200), ascii('M4A isommp42'))
  const size = frames.reduce((sum, frame) => sum + frame.size, 0), index = moov(ftyp.length + moov(0).length + 8)
  const out = new Uint8Array(ftyp.length + index.length + 8 + size)
  out.set(ftyp, 0); out.set(index, ftyp.length)
  let at = ftyp.length + index.length
  new DataView(out.buffer).setUint32(at, 8 + size); out.set(ascii('mdat'), at + 4); at += 8
  for (const frame of frames) { out.set(source.subarray(frame.offset, frame.offset + frame.size), at); at += frame.size }
  return out
}
