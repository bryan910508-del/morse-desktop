import { boxes, within, type Box } from './boxes'

// #1253: what no track of a film points to. A dash camera writes its place and time in plain letters between the pictures ("freeGPS ") and tells of them in a
// box of its own; a track taken out of a film written in fragments leaves its samples behind. A player shows none of it, so every byte outside the samples of
// the tracks that stay is written over with nothing, and every box keeps its size and its name (boxes.ts; contract 622: a changed name can cost a player the film).
interface Range { from: number; to: number }
const u32 = (bytes: Buffer, at: number, end: number): number => { if (at < 0 || at + 4 > end) throw new Error('Outside the box'); return bytes.readUInt32BE(at) }
const u64 = (bytes: Buffer, at: number, end: number): number => u32(bytes, at, end) * 0x100000000 + u32(bytes, at + 4, end)
const outer = new Set(['ftyp', 'styp', 'moov', 'moof', 'mdat', 'mfra', 'sidx', 'ssix', 'pdin', 'meta', 'udta', 'uuid'])
const inMovie = new Set(['mvhd', 'trak', 'mvex', 'udta', 'meta', 'uuid', 'iods', 'pssh', 'rmra', 'cmov', 'clip', 'ctab', 'prfl'])
const holders = new Set(['trak', 'mdia', 'minf', 'stbl', 'mvex', 'moof', 'traf'])

// The bytes of so many samples of a sound whose table gives them all one size. An old MOV counts each moment of a plain sound as one byte, whatever it
// takes; how much that is stands in the sound's own description (QuickTime File Format, Sound sample descriptions 0, 1 and 2).
function soundLength(bytes: Buffer, stbl: Box, same: number): (count: number) => number {
  const about = within(bytes, stbl, 'stsd'), ways: ((count: number) => number)[] = []
  if (!about) throw new Error('No description')
  for (const entry of boxes(bytes, about.body + 8, about.end)) {
    const at = entry.start, version = u32(bytes, at + 16, entry.end) >>> 16, channels = u32(bytes, at + 24, entry.end) >>> 16, bits = u32(bytes, at + 24, entry.end) & 0xffff
    if (version === 2) {
      const each = u32(bytes, at + 64, entry.end), moments = u32(bytes, at + 68, entry.end)
      if (each && moments) ways.push(count => Math.ceil(count / moments) * each); else if (same === 1) throw new Error('Unknown sound')
    } else if (version === 1 && u32(bytes, at + 36, entry.end) && u32(bytes, at + 44, entry.end)) {
      const moments = u32(bytes, at + 36, entry.end), each = u32(bytes, at + 44, entry.end); ways.push(count => Math.ceil(count / moments) * each)
    } else if (/^(?:raw |twos|sowt|NONE|in24|in32|fl32|fl64|lpcm|ipcm|fpcm)$/.test(entry.type)) {
      const wide = { in24: 3, in32: 4, fl32: 4, fl64: 8 }[entry.type] ?? Math.ceil(bits / 8); ways.push(count => count * channels * wide)
    } else if (/^(?:ulaw|alaw)$/.test(entry.type)) ways.push(count => count * channels)
    else if (same === 1) throw new Error('Unknown sound')
  }
  return count => Math.max(count * same, ...ways.map(way => way(count)))
}
// Where a track's samples lie, all of them, or an error: chunk by chunk (stco · co64), as many each as stsc says, each as long as stsz · stz2 says.
function* tableRanges(bytes: Buffer, track: Box): Generator<Range> {
  const media = within(bytes, track, 'mdia'), stbl = within(bytes, within(bytes, media, 'minf'), 'stbl'), handler = within(bytes, media, 'hdlr')
  if (!stbl || !handler) throw new Error('No table')
  const table = (type: string): Box | undefined => within(bytes, stbl, type), plain = table('stsz'), sizes = plain ?? table('stz2'), runs = table('stsc'), wide = table('co64'), chunks = wide ?? table('stco')
  if (!sizes || !runs || !chunks) throw new Error('No table')
  const count = u32(bytes, sizes.body + 8, sizes.end), same = plain ? u32(bytes, sizes.body + 4, sizes.end) : 0, bits = plain ? 32 : u32(bytes, sizes.body + 4, sizes.end) & 0xff
  if (![4, 8, 16, 32].includes(bits)) throw new Error('Unknown sizes')
  const size = (sample: number): number => {
    const at = sizes.body + 12 + Math.floor(sample * bits / 8)
    if (at + Math.ceil(bits / 8) > sizes.end) throw new Error('Outside the box')
    return bits === 32 ? bytes.readUInt32BE(at) : bits === 16 ? bytes.readUInt16BE(at) : bits === 8 ? bytes[at]! : sample % 2 ? bytes[at]! & 15 : bytes[at]! >> 4
  }
  const together = same ? bytes.toString('latin1', handler.body + 8, handler.body + 12) === 'soun' ? soundLength(bytes, stbl, same) : (each: number) => each * same : null
  const chunkCount = u32(bytes, chunks.body + 4, chunks.end), runCount = u32(bytes, runs.body + 4, runs.end)
  let sample = 0, run = -1, next = runCount ? u32(bytes, runs.body + 8, runs.end) : Infinity, each = 0
  if (count && next !== 1) throw new Error('Unknown chunks')
  for (let chunk = 1; chunk <= chunkCount && sample < count; chunk++) {
    while (chunk >= next) { run++; each = u32(bytes, runs.body + 12 + run * 12, runs.end); next = run + 1 < runCount ? u32(bytes, runs.body + 8 + (run + 1) * 12, runs.end) : Infinity }
    const from = wide ? u64(bytes, chunks.body + chunk * 8, chunks.end) : u32(bytes, chunks.body + 4 + chunk * 4, chunks.end), here = Math.min(each, count - sample)
    let long = 0
    if (together) long = together(here); else for (let index = 0; index < here; index++) long += size(sample + index)
    sample += here
    if (long) yield { from, to: from + long }
  }
  if (sample < count) throw new Error('Samples without a place')
}
// The same of a film written in fragments (ISO 14496-12, 8.8): each run of samples lies where its fragment says, after what came before it when it says nothing.
function* fragmentRanges(bytes: Buffer, top: Box[], movie: Box, kept: Set<number>): Generator<Range> {
  const usual = new Map<number, number>()
  for (const box of within(bytes, movie, 'mvex') ? boxes(bytes, within(bytes, movie, 'mvex')!.body, within(bytes, movie, 'mvex')!.end) : []) if (box.type === 'trex') usual.set(u32(bytes, box.body + 4, box.end), u32(bytes, box.body + 16, box.end))
  for (const moof of top) {
    if (moof.type !== 'moof') continue
    let after = moof.start
    for (const traf of boxes(bytes, moof.body, moof.end)) {
      if (traf.type !== 'traf') continue
      const parts = boxes(bytes, traf.body, traf.end), header = parts.find(box => box.type === 'tfhd')
      if (!header || parts.some(box => box.type === 'saio')) throw new Error('Unknown fragment')
      const flags = u32(bytes, header.body, header.end), id = u32(bytes, header.body + 4, header.end)
      let at = header.body + 8, base = flags & 0x20000 ? moof.start : after, size = usual.get(id) ?? 0
      if (flags & 1) { base = u64(bytes, at, header.end); at += 8 }
      if (flags & 2) at += 4
      if (flags & 8) at += 4
      if (flags & 0x10) size = u32(bytes, at, header.end)
      let from = base
      for (const run of parts) {
        if (run.type !== 'trun') continue
        const has = u32(bytes, run.body, run.end), count = u32(bytes, run.body + 4, run.end), step = [0x100, 0x200, 0x400, 0x800].filter(bit => has & bit).length * 4
        let field = run.body + 8
        if (has & 1) { from = base + (u32(bytes, field, run.end) | 0); field += 4 }
        if (has & 4) field += 4
        if (field + count * step > run.end) throw new Error('Outside the box')
        let long = has & 0x200 ? 0 : count * size
        if (has & 0x200) for (let index = 0; index < count; index++) long += u32(bytes, field + index * step + (has & 0x100 ? 4 : 0), run.end)
        if (kept.has(id) && long) yield { from, to: from + long }
        from += long
      }
      after = from
    }
  }
}
function samplesOnly(bytes: Buffer, top: Box[]): boolean {
  const media = top.filter(box => box.type === 'mdat'), movies = top.filter(box => box.type === 'moov')
  if (movies.length !== 1) return false
  const kept: Range[] = [], ids = new Set<number>()
  try {
    const parts = boxes(bytes, movies[0]!.body, movies[0]!.end)
    // An index packed away, or notes that point into the pictures' boxes themselves.
    if (parts.some(box => box.type === 'cmov') || [...top, ...parts].some(box => box.type === 'meta' && bytes.subarray(box.body, box.end).includes('iloc'))) return false
    for (const track of parts) {
      if (track.type !== 'trak') continue
      const header = within(bytes, track, 'tkhd')
      if (!header) return false
      ids.add(u32(bytes, header.body + (bytes[header.body] === 1 ? 20 : 12), header.end))
      for (const range of tableRanges(bytes, track)) kept.push(range)
    }
    for (const range of fragmentRanges(bytes, top, movies[0]!, ids)) kept.push(range)
  } catch { return false }
  // One place outside the pictures' boxes, and the count cannot be trusted: nothing is written over.
  if (!kept.length) return false
  kept.sort((one, other) => one.from - other.from)
  let box = 0
  for (const { from, to } of kept) { while (box < media.length && from >= media[box]!.end) box++; if (box === media.length || from < media[box]!.body || to > media[box]!.end) return false }
  let index = 0
  for (const each of media) {
    let at = each.body
    for (; index < kept.length && kept[index]!.from < each.end; index++) { if (kept[index]!.from > at) bytes.fill(0, at, kept[index]!.from); at = Math.max(at, kept[index]!.to) }
    if (at < each.end) bytes.fill(0, at, each.end)
  }
  return true
}
// Whether every byte that stays is accounted for. Where the samples cannot be counted to the end, the pictures' boxes stay as they are.
export function emptyLeftOver(bytes: Buffer, inPicture = false): boolean {
  const top = boxes(bytes, 0, bytes.length), end = top.at(-1)?.end ?? 0
  const empty = (list: Box[], known: Set<string>): void => { for (const box of list) if (!known.has(box.type)) bytes.fill(0, box.body, box.end) }
  const inside = (box: Box): void => { for (const part of boxes(bytes, box.body, box.end)) if (part.type === 'free' || part.type === 'skip') bytes.fill(0, part.body, part.end); else if (holders.has(part.type)) inside(part) }
  if (!top.some(box => box.type === 'moov')) return false
  // Behind a picture's own film stand notes that may read like a box: there only what is one for certain is emptied.
  empty(inPicture ? top.filter(box => box.type === 'free' || box.type === 'skip' || /gps/i.test(box.type)) : top, outer)
  for (const box of top) { if (box.type === 'moov') empty(boxes(bytes, box.body, box.end), inMovie); if (box.type === 'moov' || box.type === 'moof') inside(box) }
  // What stands after the last box is no box (a Samsung's own notes); a box cut short is one. After a picture's own film the notes say where that film
  // lies, and what they tell of the moment is taken out there (noTrailer, capture-metadata.ts).
  const cut = end < bytes.length && outer.has(bytes.toString('latin1', end + 4, end + 8))
  if (end < bytes.length && !cut && !inPicture) bytes.fill(0, end)
  return !cut && samplesOnly(bytes, top)
}
