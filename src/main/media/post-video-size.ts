import { maxPostVideoEdge, maxPostVideoSeconds } from '../../shared/channel-post-photo'
import { tr } from '../../shared/i18n'

// #545: the picture size of a post's MP4, read from its own video track header. What Desktop sends is written by the
// window's MediaRecorder, a fragmented MP4 (moov, then moof/mdat pairs) whose movie header carries no length, so only
// the size is read here; the length is the one the window measured, bounded by the post rules.
export function postVideoSize(bytes: Uint8Array): { width: number; height: number } {
  const fail = (): never => { throw new Error(tr('게시할 영상을 다시 준비해 주세요.')) }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let count = 0
  const boxes = (start: number, end: number): { type: string; start: number; end: number }[] => {
    const found: { type: string; start: number; end: number }[] = []
    while (start + 8 <= end) {
      if (++count > 100000) return fail()
      let length = view.getUint32(start), header = 8
      const type = String.fromCharCode(bytes[start + 4]!, bytes[start + 5]!, bytes[start + 6]!, bytes[start + 7]!)
      if (length === 1) {
        if (start + 16 > end) return fail()
        const extended = view.getBigUint64(start + 8)
        if (extended > BigInt(Number.MAX_SAFE_INTEGER)) return fail()
        length = Number(extended); header = 16
      } else if (length === 0) length = end - start
      if (length < header || start + length > end) return fail()
      found.push({ type, start: start + header, end: start + length }); start += length
    }
    return found
  }
  const top = boxes(0, bytes.byteLength)
  if (top[0]?.type !== 'ftyp') return fail()
  const movie = top.filter(box => box.type === 'moov')
  if (movie.length !== 1) return fail()
  let size: { width: number; height: number } | null = null
  for (const track of boxes(movie[0]!.start, movie[0]!.end).filter(box => box.type === 'trak')) {
    const parts = boxes(track.start, track.end), header = parts.find(box => box.type === 'tkhd'), media = parts.find(box => box.type === 'mdia')
    const handler = media && boxes(media.start, media.end).find(box => box.type === 'hdlr')
    if (!header || !handler || handler.end - handler.start < 12) return fail()
    const kind = String.fromCharCode(...bytes.subarray(handler.start + 8, handler.start + 12))
    if (kind !== 'vide') continue
    const at = bytes[header.start] === 1 ? 88 : 76
    if (header.end - header.start < at + 8 || size) return fail()
    const width = Math.round(view.getUint32(header.start + at) / 65536), height = Math.round(view.getUint32(header.start + at + 4) / 65536)
    // #612: a phone's upright video is written lying down and turned by the track's matrix (a b u c d v x y w: a = d = 0).
    const turned = !view.getUint32(header.start + at - 36) && !view.getUint32(header.start + at - 20) && view.getUint32(header.start + at - 32) !== 0
    size = turned ? { width: height, height: width } : { width, height }
  }
  if (!size || size.width < 1 || size.height < 1) return fail()
  return size
}

// Review 12-22 23:5x ①: the length of a post's MP4, measured from the file — the longest track's time: each fragment's
// start (tfdt) and its samples' durations (trun, else tfhd / trex defaults), over that track's media timescale. A plain
// MP4 (no fragments) is read from its media header's duration. The window's own figure is not trusted alone.
export function postVideoSeconds(bytes: Uint8Array): number {
  const fail = (): never => { throw new Error(tr('게시할 영상을 다시 준비해 주세요.')) }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const u32 = (at: number): number => at + 4 <= bytes.byteLength ? view.getUint32(at) : fail()
  const u64 = (at: number): number => { if (at + 8 > bytes.byteLength) fail(); const value = view.getBigUint64(at); return value > BigInt(Number.MAX_SAFE_INTEGER) ? fail() : Number(value) }
  let count = 0
  const boxes = (start: number, end: number): { type: string; start: number; end: number }[] => {
    const found: { type: string; start: number; end: number }[] = []
    while (start + 8 <= end) {
      if (++count > 200000) return fail()
      let length = view.getUint32(start), header = 8
      const type = String.fromCharCode(bytes[start + 4]!, bytes[start + 5]!, bytes[start + 6]!, bytes[start + 7]!)
      if (length === 1) { length = u64(start + 8); header = 16 } else if (length === 0) length = end - start
      if (length < header || start + length > end) return fail()
      found.push({ type, start: start + header, end: start + length }); start += length
    }
    return found
  }
  const find = (start: number, end: number, type: string) => boxes(start, end).find(box => box.type === type)
  const top = boxes(0, bytes.byteLength), movie = top.find(box => box.type === 'moov') ?? fail()
  const tracks = new Map<number, { scale: number; plain: number; end: number; duration: number }>()
  for (const trak of boxes(movie.start, movie.end).filter(box => box.type === 'trak')) {
    const tkhd = find(trak.start, trak.end, 'tkhd') ?? fail(), mdia = find(trak.start, trak.end, 'mdia') ?? fail(), mdhd = find(mdia.start, mdia.end, 'mdhd') ?? fail()
    const id = u32(tkhd.start + (bytes[tkhd.start] === 1 ? 20 : 12)), wide = bytes[mdhd.start] === 1
    const scale = u32(mdhd.start + (wide ? 20 : 12)), plain = wide ? u64(mdhd.start + 24) : u32(mdhd.start + 16)
    if (!scale) fail()
    tracks.set(id, { scale, plain, end: 0, duration: 0 })
  }
  const mvex = find(movie.start, movie.end, 'mvex')
  for (const trex of mvex ? boxes(mvex.start, mvex.end).filter(box => box.type === 'trex') : []) { const track = tracks.get(u32(trex.start + 4)); if (track) track.duration = u32(trex.start + 12) }
  let fragments = 0
  for (const moof of top.filter(box => box.type === 'moof')) {
    for (const traf of boxes(moof.start, moof.end).filter(box => box.type === 'traf')) {
      const tfhd = find(traf.start, traf.end, 'tfhd') ?? fail(), flags = u32(tfhd.start) & 0xffffff, track = tracks.get(u32(tfhd.start + 4)) ?? fail()
      let at = tfhd.start + 8
      if (flags & 0x1) at += 8
      if (flags & 0x2) at += 4
      const fallback = flags & 0x8 ? u32(at) : track.duration
      const tfdt = find(traf.start, traf.end, 'tfdt')
      let time = tfdt ? (bytes[tfdt.start] === 1 ? u64(tfdt.start + 4) : u32(tfdt.start + 4)) : track.end
      for (const trun of boxes(traf.start, traf.end).filter(box => box.type === 'trun')) {
        const run = u32(trun.start) & 0xffffff, samples = u32(trun.start + 4)
        let field = trun.start + 8 + (run & 0x1 ? 4 : 0) + (run & 0x4 ? 4 : 0)
        const step = [0x100, 0x200, 0x400, 0x800].filter(bit => run & bit).length * 4
        if (samples > 1_000_000 || field + samples * step > trun.end) fail()
        for (let index = 0; index < samples; index++, field += step) time += run & 0x100 ? u32(field) : fallback
      }
      track.end = Math.max(track.end, time); fragments++
    }
  }
  let longest = 0
  for (const track of tracks.values()) longest = Math.max(longest, (fragments ? track.end : track.plain) / track.scale)
  return longest
}

// Review 12-22 23:5x ⑥: a post video is H.264 (avc1 / avc3) with AAC (mp4a) or no sound — the sample entries of its
// tracks, read from the file; VP9, Opus or anything else in MP4 is not taken.
export function postVideoCodecsOk(bytes: Uint8Array): boolean {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const boxes = (start: number, end: number): { type: string; start: number; end: number }[] => {
    const found: { type: string; start: number; end: number }[] = []
    while (start + 8 <= end && found.length < 10000) {
      let length = view.getUint32(start), header = 8
      if (length === 1) { if (start + 16 > end) return found; length = Number(view.getBigUint64(start + 8)); header = 16 } else if (length === 0) length = end - start
      if (length < header || start + length > end) return found
      found.push({ type: String.fromCharCode(bytes[start + 4]!, bytes[start + 5]!, bytes[start + 6]!, bytes[start + 7]!), start: start + header, end: start + length }); start += length
    }
    return found
  }
  const find = (box: { start: number; end: number } | undefined, type: string) => box && boxes(box.start, box.end).find(child => child.type === type)
  const movie = boxes(0, bytes.byteLength).find(box => box.type === 'moov')
  if (!movie) return false
  let video = 0
  for (const trak of boxes(movie.start, movie.end).filter(box => box.type === 'trak')) {
    const mdia = find(trak, 'mdia'), hdlr = find(mdia, 'hdlr'), stsd = find(find(find(mdia, 'minf'), 'stbl'), 'stsd')
    if (!hdlr || !stsd || hdlr.end - hdlr.start < 12) return false
    const kind = String.fromCharCode(...bytes.subarray(hdlr.start + 8, hdlr.start + 12)), entries = boxes(stsd.start + 8, stsd.end).map(box => box.type)
    if (!entries.length) return false
    if (kind === 'vide') { if (!entries.every(entry => entry === 'avc1' || entry === 'avc3')) return false; video++ }
    else if (kind === 'soun') { if (!entries.every(entry => entry === 'mp4a')) return false }
  }
  return video === 1
}

// #612: whether a picked file can go as it is — an MP4 (not a MOV) with one H.264 picture of 8 bits every phone plays (baseline,
// main or high, up to level 5.1, up to 1920 px) and at most one AAC sound, a minute at most. Not one that says or holds more than
// it shows: another track with words in it (a drone's subtitles say its place), or a cut that kept what was cut away.
export function postVideoAsPicked(bytes: Uint8Array): { width: number; height: number; duration: number } | null {
  const file = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const boxes = (start: number, end: number): { type: string; start: number; end: number }[] => {
    const found: { type: string; start: number; end: number }[] = []
    while (start + 8 <= end) {
      let length = file.readUInt32BE(start), header = 8
      if (length === 1 && start + 16 <= end) { length = Number(file.readBigUInt64BE(start + 8)); header = 16 } else if (length === 0) length = end - start
      if (length < header || start + length > end) break
      found.push({ type: file.toString('latin1', start + 4, start + 8), start: start + header, end: start + length }); start += length
    }
    return found
  }
  const find = (box: { start: number; end: number } | undefined, type: string) => box && boxes(box.start, box.end).find(child => child.type === type)
  try {
    if (file.toString('latin1', 8, 12) === 'qt  ' || !postVideoCodecsOk(bytes)) return null
    const size = postVideoSize(bytes), duration = postVideoSeconds(bytes)
    if (Math.max(size.width, size.height) > maxPostVideoEdge || duration <= 0 || duration > maxPostVideoSeconds) return null
    const top = boxes(0, file.length), movie = top.find(box => box.type === 'moov'), header = find(movie, 'mvhd')
    if (!movie || !header) return null
    const wide = file[header.start] === 1, scale = file.readUInt32BE(header.start + (wide ? 20 : 12))
    const shown = (wide ? Number(file.readBigUInt64BE(header.start + 24)) : file.readUInt32BE(header.start + 16)) / scale
    if (!top.some(box => box.type === 'moof') && !(Math.abs(duration - shown) <= .5)) return null
    let sounds = 0
    for (const track of boxes(movie.start, movie.end).filter(box => box.type === 'trak')) {
      const media = find(track, 'mdia'), handler = find(media, 'hdlr')!, kind = file.toString('latin1', handler.start + 8, handler.start + 12)
      if (kind === 'soun') { if (++sounds > 1) return null } else if (kind === 'vide') {
        const entry = find(find(find(media, 'minf'), 'stbl'), 'stsd')!, picture = boxes(entry.start + 8, entry.end)
        const config = picture.length === 1 ? boxes(picture[0]!.start + 78, picture[0]!.end).find(box => box.type === 'avcC') : undefined
        if (!config || Math.max(file.readUInt16BE(picture[0]!.start + 24), file.readUInt16BE(picture[0]!.start + 26)) > maxPostVideoEdge ||
          ![66, 77, 100].includes(file[config.start + 1]!) || file[config.start + 3]! > 51) return null
      // Timed notes are left out as every video's are (capture-metadata.ts).
      } else if (kind !== 'meta') return null
    }
    return { ...size, duration }
  } catch { return null }
}
