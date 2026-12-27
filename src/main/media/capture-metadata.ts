import { createHash } from 'node:crypto'
import { inflateSync } from 'node:zlib'
import { stickerKind } from '../../shared/stickers'

// #563: what goes out says nothing of where a picture or a video was made, and a video neither when nor with what device
// (iOS MorseVideoExportMetadata.swift, one rule for the three apps). A photo is drawn anew before it goes (chat-photo-worker.ts)
// and the Mac's video export writes no metadata of its source (native/morse-media); here is what goes out as it was picked.
// #622 (the user 12-23, contracts/622-place-out-of-files.md): a picture or a video chosen «파일로» says no place either. It keeps all
// else: its size, its day, its camera. Telegram sends such a file as it is; here it differs on purpose.
//
// Written over in place, in the copy that is sent: every box keeps its size, so nothing that points into the file moves.
interface Box { type: string; start: number; body: number; end: number }
function boxes(bytes: Buffer, from: number, to: number): Box[] {
  const list: Box[] = []
  for (let start = from; start + 8 <= to;) {
    let size = bytes.readUInt32BE(start), body = start + 8
    if (size === 1) {
      if (start + 16 > to) break
      size = bytes.readUInt32BE(start + 8) * 0x100000000 + bytes.readUInt32BE(start + 12); body = start + 16
    } else if (size === 0) size = to - start
    if (size < body - start || start + size > to) break
    list.push({ type: bytes.toString('latin1', start + 4, start + 8), start, body, end: start + size })
    start += size
  }
  return list
}
const within = (bytes: Buffer, box: Box | undefined, type: string): Box | undefined => box && boxes(bytes, box.body, box.end).find(each => each.type === type)
function blank(bytes: Buffer, box: Box): void { bytes.write('free', box.start + 4, 'latin1'); bytes.fill(0, box.body, box.end) }
// mvhd · tkhd · mdhd begin alike: a version, three flag bytes, then when it was made and changed (32 bits each, 64 in version 1).
function noTimes(bytes: Buffer, box: Box | undefined): void {
  if (!box) return
  const length = bytes[box.body] === 1 ? 16 : 8
  if (box.body + 4 + length <= box.end) bytes.fill(0, box.body + 4, box.body + 4 + length)
}
// Where a track's samples lie in the file: chunk by chunk (stco · co64), as many samples each as stsc says, each as long as stsz says.
function samples(bytes: Buffer, stbl: Box | undefined): { from: number; to: number }[] {
  const table = (type: string): Box | undefined => within(bytes, stbl, type)
  const sizes = table('stsz'), runs = table('stsc'), wide = table('co64'), chunks = wide ?? table('stco')
  if (!sizes || !runs || !chunks || sizes.end - sizes.body < 12 || runs.end - runs.body < 8 || chunks.end - chunks.body < 8) return []
  const same = bytes.readUInt32BE(sizes.body + 4), count = bytes.readUInt32BE(sizes.body + 8), step = wide ? 8 : 4
  const chunkCount = Math.min(bytes.readUInt32BE(chunks.body + 4), Math.floor((chunks.end - chunks.body - 8) / step))
  const runCount = Math.min(bytes.readUInt32BE(runs.body + 4), Math.floor((runs.end - runs.body - 8) / 12))
  const list: { from: number; to: number }[] = []
  let sample = 0, run = 0
  for (let chunk = 0; chunk < chunkCount && sample < count; chunk++) {
    while (run + 1 < runCount && bytes.readUInt32BE(runs.body + 8 + (run + 1) * 12) <= chunk + 1) run++
    const at = chunks.body + 8 + chunk * step, from = wide ? bytes.readUInt32BE(at) * 0x100000000 + bytes.readUInt32BE(at + 4) : bytes.readUInt32BE(at)
    let to = from
    for (let left = runCount ? bytes.readUInt32BE(runs.body + 8 + run * 12 + 4) : 0; left > 0 && sample < count; left--, sample++) {
      if (!same && sizes.body + 16 + sample * 4 > sizes.end) return list
      to += same || bytes.readUInt32BE(sizes.body + 12 + sample * 4)
    }
    list.push({ from, to })
  }
  return list
}
const adobeXMP = Buffer.from('be7acfcb97a942e89c71999491e3afac', 'hex')
// A track taken out: its samples are written over where they lie, and what is left points to it no more.
const handlerOf = (bytes: Buffer, track: Box): string => { const hdlr = within(bytes, within(bytes, track, 'mdia'), 'hdlr'); return hdlr && hdlr.end - hdlr.body >= 12 ? bytes.toString('latin1', hdlr.body + 8, hdlr.body + 12) : '' }
const tableOf = (bytes: Buffer, track: Box): Box | undefined => within(bytes, within(bytes, within(bytes, track, 'mdia'), 'minf'), 'stbl')
function leaveOutTracks(bytes: Buffer, movie: Box, media: Box[], out: (track: Box, handler: string) => boolean): void {
  const tracks = boxes(bytes, movie.body, movie.end).filter(box => box.type === 'trak'), gone = tracks.filter(track => out(track, handlerOf(bytes, track)))
  for (const track of gone) {
    for (const { from, to } of samples(bytes, tableOf(bytes, track))) if (media.some(each => from >= each.body && to <= each.end)) bytes.fill(0, from, to)
    blank(bytes, track)
  }
  if (gone.length) for (const track of tracks) { const points = gone.includes(track) ? undefined : within(bytes, track, 'tref'); if (points) blank(bytes, points) }
}
// An MP4 or MOV sent as a video: the movie's and the tracks' own notes (udta, meta: place, moment, maker, model), their times, and
// every track that is neither its picture nor its sound: an iPhone's timed notes, a drone's subtitles that say its place.
export function leaveOutVideoMetadata(bytes: Buffer): void {
  const top = boxes(bytes, 0, bytes.length), media = top.filter(box => box.type === 'mdat')
  for (const box of top) {
    // A picture file's own «meta» (handler «pict») is the picture itself.
    const notes = box.type === 'meta' && !bytes.subarray(box.body, Math.min(box.end, box.body + 32)).includes('pict')
    if (box.type === 'udta' || notes || (box.type === 'uuid' && bytes.subarray(box.body, box.body + 16).equals(adobeXMP))) blank(bytes, box)
    if (box.type !== 'moov') continue
    leaveOutTracks(bytes, box, media, (_track, handler) => handler !== '' && handler !== 'vide' && handler !== 'soun')
    for (const part of boxes(bytes, box.body, box.end)) {
      if (part.type === 'udta' || part.type === 'meta') blank(bytes, part)
      else if (part.type === 'mvhd') noTimes(bytes, part)
      else if (part.type === 'trak') {
        for (const note of boxes(bytes, part.body, part.end)) if (note.type === 'udta' || note.type === 'meta') blank(bytes, note)
        noTimes(bytes, within(bytes, part, 'tkhd')); noTimes(bytes, within(bytes, within(bytes, part, 'mdia'), 'mdhd'))
      }
    }
  }
}

// IPTC: the city, the part of it, the state, the country and their codes. In a TIFF it stands by itself (0x83bb) or among
// Photoshop's resources (0x8649, the one numbered 0x0404); in a JPEG among those, after «Photoshop 3.0».
function noPlaceInIPTC(bytes: Buffer): void {
  for (let at = 0; at + 5 <= bytes.length && bytes[at] === 0x1c;) {
    const length = bytes.readUInt16BE(at + 3), end = at + 5 + length
    if (length > 0x7fff || end > bytes.length) return
    if (bytes[at + 1] === 2 && [26, 27, 90, 92, 95, 100, 101].includes(bytes[at + 2]!)) bytes.fill(0x20, at + 5, end)
    at = end
  }
}
function noPlaceInPhotoshop(bytes: Buffer): void {
  for (let at = 0; at + 12 <= bytes.length && bytes.toString('latin1', at, at + 4) === '8BIM';) {
    const size = at + 6 + (bytes[at + 6]! + 2 & ~1)
    if (size + 4 > bytes.length) return
    const from = size + 4, to = from + bytes.readUInt32BE(size)
    if (to > bytes.length) return
    if (bytes.readUInt16BE(at + 4) === 0x0404) noPlaceInIPTC(bytes.subarray(from, to))
    at = to + (to - from) % 2
  }
}
// The place in a picture's EXIF: the GPS directory the first directory points to is emptied, its values written over.
const valueSizes = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8]
function noPlaceInTIFF(bytes: Buffer, base: number): void {
  if (base + 8 > bytes.length) return
  const little = bytes[base] === 0x49, u16 = (at: number) => little ? bytes.readUInt16LE(at) : bytes.readUInt16BE(at), u32 = (at: number) => little ? bytes.readUInt32LE(at) : bytes.readUInt32BE(at)
  const directory = (offset: number): { at: number; count: number } | null => {
    const at = base + offset
    if (offset < 8 || at + 2 > bytes.length) return null
    const count = u16(at)
    return count && count <= 512 && at + 2 + count * 12 <= bytes.length ? { at, count } : null
  }
  const first = directory(u32(base + 4))
  for (let index = 0; first && index < first.count; index++) {
    const entry = first.at + 2 + index * 12, tag = u16(entry)
    if (tag === 0x83bb || tag === 0x8649) {
      const from = base + u32(entry + 8), part = bytes.subarray(from, from + (valueSizes[u16(entry + 2)] ?? 0) * u32(entry + 4))
      if (tag === 0x83bb) noPlaceInIPTC(part); else noPlaceInPhotoshop(part)
    }
    if (tag !== 0x8825 || ![4, 13].includes(u16(entry + 2)) || u32(entry + 4) !== 1) continue
    const place = directory(u32(entry + 8))
    if (!place) continue
    for (let item = 0; item < place.count; item++) {
      const at = place.at + 2 + item * 12, length = (valueSizes[u16(at + 2)] ?? 0) * u32(at + 4), value = base + u32(at + 8)
      if (length > 4 && length <= 65536 && value + length <= bytes.length) bytes.fill(0, value, value + length)
    }
    bytes.fill(0, place.at, place.at + 2 + place.count * 12)
  }
}
// The same in its XMP, a piece of XML text: what names a place gives way to as many spaces. A drone writes its own names
// (drone-dji:GpsLatitude); a name may hold its words inside further tags.
const placeNames = '(?:photoshop:(?:City|State|Country)|Iptc4xmpCore:(?:Location|CountryCode)|Iptc4xmpExt:(?:City|Sublocation|ProvinceState|CountryName|CountryCode|WorldRegion|LocationName|LocationId)|[\\w-]+:(?:G[Pp][Ss]\\w*|Latitude|Longt?itude))'
const placeValue = new RegExp(`${placeNames}\\s*=\\s*(?:"[^"]*"|'[^']*')|<(${placeNames})(?:\\s[^>]*[^/>])?>[\\s\\S]*?</\\1>`, 'g')
const withoutPlaces = (words: string): string => words.replace(placeValue, all => ' '.repeat(all.length))
function noPlaceInWords(bytes: Buffer): boolean {
  const before = bytes.toString('latin1'), after = withoutPlaces(before)
  if (after !== before) bytes.write(after, 0, 'latin1')
  return after !== before
}
function noPlaceInXMP(bytes: Buffer): void {
  const open = '<x:xmpmeta', close = '</x:xmpmeta>'
  for (let start = bytes.indexOf(open, 0, 'latin1'); start >= 0; start = bytes.indexOf(open, start + 1, 'latin1')) {
    const end = bytes.indexOf(close, start, 'latin1')
    if (end < 0) return
    noPlaceInWords(bytes.subarray(start, end))
  }
}
const starts = (bytes: Buffer, mark: string): boolean => bytes.length >= mark.length && bytes.toString('latin1', 0, mark.length) === mark
// A JPEG, piece by piece up to its picture; then the pictures (a phone's second one) and the film (a live photo's) that follow it.
const extended = 'http://ns.adobe.com/xmp/extension/\0'
function noPlaceInJPEG(bytes: Buffer): void {
  const long: { offset: number; words: Buffer }[] = []
  let at = 2, over = false
  while (at + 4 <= bytes.length && bytes[at] === 0xff && !over) {
    const marker = bytes[at + 1]!
    if (marker === 0xff) { at++; continue }
    if (marker === 0xd9) { over = true; break }
    const end = at + 2 + bytes.readUInt16BE(at + 2)
    if (end > bytes.length || end < at + 4) break
    const part = bytes.subarray(at + 4, end)
    if (marker === 0xe1 && starts(part, 'Exif\0\0')) noPlaceInTIFF(part.subarray(6), 0)
    else if (marker === 0xe1 && starts(part, 'http://ns.adobe.com/xap/1.0/\0')) noPlaceInWords(part.subarray(29))
    else if (marker === 0xe1 && starts(part, extended) && part.length > 75) long.push({ offset: part.readUInt32BE(71), words: part.subarray(75) })
    else if (marker === 0xed && starts(part, 'Photoshop 3.0\0')) noPlaceInPhotoshop(part.subarray(14))
    at = end
    // The picture's own data runs to the next mark that is neither a stuffed byte nor a restart.
    if (marker === 0xda) while (at + 1 < bytes.length) {
      at = bytes.indexOf(0xff, at)
      if (at < 0) return void noPlaceInLong(bytes, long)
      const next = bytes[at + 1]
      if (next !== undefined && next !== 0 && next !== 0xff && (next < 0xd0 || next > 0xd7)) break
      at += next === 0xff ? 1 : 2
    }
  }
  noPlaceInLong(bytes, long)
  if (!over) return
  const rest = bytes.subarray(at + 2), picture = rest.indexOf(Buffer.from([0xff, 0xd8, 0xff])), film = rest.indexOf('ftyp', 0, 'latin1')
  if (picture >= 0) noPlaceInJPEG(rest.subarray(picture))
  if (film >= 4) noPlaceInMovie(rest.subarray(film - 4))
}
// An XMP too long for one piece is cut anywhere, a name in two as well, and is called by its MD5 there and in the first XMP.
function noPlaceInLong(bytes: Buffer, pieces: { offset: number; words: Buffer }[]): void {
  if (!pieces.length) return
  pieces.sort((one, other) => one.offset - other.offset)
  const whole = Buffer.concat(pieces.map(piece => piece.words)), old = createHash('md5').update(whole).digest('hex').toUpperCase()
  if (!noPlaceInWords(whole)) return
  let from = 0
  for (const { words } of pieces) { whole.copy(words, 0, from, from + words.length); from += words.length }
  const first = pieces[0]!.words, named = Buffer.from(first.buffer, first.byteOffset - 40, 32).toString('latin1'), name = createHash('md5').update(whole).digest('hex').toUpperCase()
  for (const each of new Set([old, named])) for (let at = bytes.indexOf(each, 0, 'latin1'); at >= 0; at = bytes.indexOf(each, at + 32, 'latin1')) bytes.write(name, at, 'latin1')
}
function crc32(bytes: Buffer): number {
  let value = 0xffffffff
  for (const byte of bytes) { value ^= byte; for (let bit = 0; bit < 8; bit++) value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1 }
  return (value ^ 0xffffffff) >>> 0
}
// A PNG: its EXIF and its XMP. What is pressed small cannot be written over inside, so all of it goes when it names a place, as do
// ImageMagick's copies of a photo's notes: the piece stays, of a kind nothing reads.
function noPlaceInPNG(bytes: Buffer): void {
  for (let at = 8; at + 12 <= bytes.length;) {
    const end = at + 12 + bytes.readUInt32BE(at)
    if (end > bytes.length) return
    const type = bytes.toString('latin1', at + 4, at + 8), part = bytes.subarray(at + 8, end - 4), before = Buffer.from(['eXIf', 'iTXt', 'tEXt', 'zTXt'].includes(type) ? part : [])
    if (type === 'eXIf') noPlaceInTIFF(part, 0)
    else if (type === 'iTXt' && starts(part, 'XML:com.adobe.xmp\0')) {
      if (part[18] !== 1) noPlaceInWords(part.subarray(20))
      else {
        const words = part.indexOf(0, part.indexOf(0, 20) + 1) + 1
        let told = true
        try { const text = inflateSync(part.subarray(words), { maxOutputLength: 16 * 1024 * 1024 }).toString('latin1'); told = withoutPlaces(text) !== text } catch { /* what cannot be read is not sent */ }
        if (told) { bytes.write('frEe', at + 4, 'latin1'); part.fill(0) }
      }
    } else if ((type === 'tEXt' || type === 'zTXt') && /^Raw profile type (?:exif|app1|xmp|iptc)\0/i.test(part.toString('latin1', 0, 40))) { bytes.write('frEe', at + 4, 'latin1'); part.fill(0) }
    if (before.length && !before.equals(part)) bytes.writeUInt32BE(crc32(bytes.subarray(at + 4, end - 4)), end - 4)
    at = end
  }
}
function noPlaceInWebP(bytes: Buffer): void {
  for (let at = 12; at + 8 <= bytes.length;) {
    const type = bytes.toString('latin1', at, at + 4), length = bytes.readUInt32LE(at + 4), part = bytes.subarray(at + 8, at + 8 + length)
    if (part.length < length) return
    if (type === 'EXIF') noPlaceInTIFF(starts(part, 'Exif\0\0') ? part.subarray(6) : part, 0)
    else if (type === 'XMP ') noPlaceInWords(part)
    at += 8 + length + length % 2
  }
}
// An MP4 or MOV sent as a file: only what says the place, in its notes and in what runs beside its picture.
const placeKey = /location|gps|coordinate/i
const placeSaid = /GPS\s*[:(=]\s*[-+]?\d|(?:lat(?:itude)?|lon(?:g(?:t?itude)?)?)\s*[:=\]]?\s*[-+]?\d{1,3}\.\d|[-+]\d{1,2}\.\d{3,}[-+]\d{1,3}\.\d{3,}|-?\d{1,3}\.\d{4,}\s*[,; ]\s*-?\d{1,3}\.\d{4,}/i
// One called by its number stays, its name and its words written over: over a number it finds no name for, Android's own reader gives up the whole film.
function unsay(bytes: Buffer, key: Box, own: Box[]): void {
  bytes.fill('-', key.body, key.end, 'latin1')
  for (const value of own) if (value.type === 'data' && value.body + 8 <= value.end) bytes.fill(0x20, value.body + 8, value.end); else blank(bytes, value)
}
// Whether it could be read: iTunes' notes are looked at one by one, so a title that says «GPS» keeps the artist and the cover (#666).
function noPlaceInNotes(bytes: Buffer, notes: Box): boolean {
  if (notes.type === 'udta') {
    for (const note of boxes(bytes, notes.body, notes.end)) {
      if (note.type === 'meta' && noPlaceInNotes(bytes, note)) continue
      if (note.type === '\u00a9xyz' || note.type === 'loci' || bytes.subarray(note.body, note.end).includes('GPS')) blank(bytes, note)
    }
    return true
  }
  // «meta» begins with four more bytes in an MP4, not in a MOV; its «keys» name what its «ilst» says, by number.
  const inside = boxes(bytes, /^(?:hdlr|mhdr|keys|ilst|free)$/.test(bytes.toString('latin1', notes.body + 4, notes.body + 8)) ? notes.body : notes.body + 4, notes.end)
  const table = inside.find(box => box.type === 'keys'), keys = table ? boxes(bytes, table.body + 8, table.end) : []
  const list = inside.find(box => box.type === 'ilst')
  if (!list) return false
  for (const item of boxes(bytes, list.body, list.end)) {
    const own = boxes(bytes, item.body, item.end), key = keys[bytes.readUInt32BE(item.start + 4) - 1], called = own.find(box => box.type === 'name') ?? key, name = called ? bytes.toString('latin1', called.body, called.end) : ''
    if (item.type === '\u00a9xyz' || placeKey.test(name) || (item.type !== 'covr' && placeSaid.test(bytes.toString('latin1', item.body, Math.min(item.end, item.body + 65536))))) if (key) unsay(bytes, key, own); else blank(bytes, item)
  }
  return true
}
function saysPlace(bytes: Buffer, track: Box, handler: string): boolean {
  if (['vide', 'soun', 'tmcd', 'hint', 'auxv', 'pict', ''].includes(handler)) return false
  const table = tableOf(bytes, track), kinds = within(bytes, table, 'stsd'), kind = kinds ? bytes.toString('latin1', kinds.body, kinds.end) : ''
  // An iPhone's timed notes name what they hold; a camera's own (GoPro, DJI, Sony) are not read, and hold its place.
  if (handler === 'meta') return !kind.includes('mebx') || placeKey.test(kind)
  if (/gpmd|camm|djmd|rtmd/.test(kind)) return true
  return samples(bytes, table).some(({ from, to }) => placeSaid.test(bytes.toString('latin1', from, Math.min(to, from + 65536)).replaceAll('\0', '')))
}
function noPlaceInMovie(bytes: Buffer): void {
  const top = boxes(bytes, 0, bytes.length), media = top.filter(box => box.type === 'mdat')
  for (const box of top) {
    if (box.type === 'udta' || box.type === 'meta') noPlaceInNotes(bytes, box)
    if (box.type !== 'moov') continue
    leaveOutTracks(bytes, box, media, (track, handler) => saysPlace(bytes, track, handler))
    for (const part of boxes(bytes, box.body, box.end)) {
      if (part.type === 'udta' || part.type === 'meta') noPlaceInNotes(bytes, part)
      else if (part.type === 'trak') for (const note of boxes(bytes, part.body, part.end)) if (note.type === 'udta' || note.type === 'meta') noPlaceInNotes(bytes, note)
    }
  }
  noPlaceInXMP(bytes)
}
// A GIF's XMP stands in a block of its own, cut into pieces of 255 at most with each one's length before it. So it is read joined and put back piece
// by piece: a length written over costs the file its pictures, and a name cut in two is not found. Adobe's own stands there uncut, before a tail that
// ends the block (XMP specification part 3, 1.1.2).
function noPlaceInGIF(bytes: Buffer): void {
  const mark = '!\xff\x0bXMP DataXMP'
  for (let at = bytes.indexOf(mark, 0, 'latin1'); at >= 0; at = bytes.indexOf(mark, at + 14, 'latin1')) {
    const from = at + 14
    if (/^[\t\n\r ]*(?:\xef\xbb\xbf)?[\t\n\r ]*<[?!\w]/.test(bytes.toString('latin1', from, from + 16))) {
      const tail = bytes.indexOf('\x01\xff\xfe\xfd', from, 'latin1'), end = bytes.indexOf(0, from)
      noPlaceInWords(bytes.subarray(from, tail >= 0 && (end < 0 || tail < end) ? tail : end >= 0 ? end : bytes.length)); continue
    }
    const pieces: Buffer[] = []
    for (let piece = from; piece < bytes.length && bytes[piece]; piece += 1 + bytes[piece]!) pieces.push(bytes.subarray(piece + 1, piece + 1 + bytes[piece]!))
    const whole = Buffer.concat(pieces)
    if (!noPlaceInWords(whole)) continue
    let read = 0
    for (const piece of pieces) { whole.copy(piece, 0, read, read + piece.length); read += piece.length }
  }
}
// A picture or a video that goes as a file. What it is, is read from its first bytes: a document is not touched, and what cannot be
// followed (cut short, broken) goes as it is.
export function leaveOutPlace(bytes: Buffer): void {
  try {
    if (starts(bytes, '\xff\xd8\xff')) return noPlaceInJPEG(bytes)
    if (starts(bytes, '\x89PNG\r\n\x1a\n')) return noPlaceInPNG(bytes)
    if (starts(bytes, 'RIFF') && bytes.toString('latin1', 8, 12) === 'WEBP') return noPlaceInWebP(bytes)
    if (starts(bytes, 'GIF8')) return noPlaceInGIF(bytes)
    const tiff = Buffer.from('II*\0', 'latin1'), motorola = Buffer.from('MM\0*', 'latin1'), boxed = bytes.length >= 16 && bytes.toString('latin1', 4, 8) === 'ftyp'
    const top = boxed || /^(?:moov|mdat|wide|free|skip|pnot)$/.test(bytes.toString('latin1', 4, 8)) ? boxes(bytes, 0, bytes.length) : []
    if (top.some(box => box.type === 'moov')) return noPlaceInMovie(bytes)
    if (!boxed && !['II*\0', 'MM\0*', 'IIRO', 'IIRS', 'MMOR', 'IIU\0'].some(mark => starts(bytes, mark))) return
    // The EXIF of a boxed picture (HEIC, AVIF) lies where its item table says; its own first bytes are found without reading the table.
    if (!boxed) noPlaceInTIFF(bytes, 0)
    else for (const mark of [tiff, motorola]) for (let at = bytes.indexOf(mark); at >= 0; at = bytes.indexOf(mark, at + 1)) noPlaceInTIFF(bytes, at)
    // A live photo's film.
    for (const box of top) if (box.type === 'mpvd') noPlaceInMovie(bytes.subarray(box.body, box.end))
    noPlaceInXMP(bytes)
  } catch { /* broken: it goes as it is */ }
}
// What is sent, by what it is sent as.
export function leaveOutToSend(bytes: Buffer, kind: string): void { if (kind === 'video') leaveOutVideoMetadata(bytes); else leaveOutPlace(bytes) }
// A sticker made here goes to a set or the favourites as the bytes it was cut to, and where this device cannot cut one (Windows) as it was
// picked: neither says where, when or with what it was made. In a copy, and before its id, which is these bytes' SHA-256, is taken.
export function stickerToSend(bytes: Uint8Array): Uint8Array {
  const own = Buffer.from(bytes)
  leaveOutToSend(own, stickerKind(own) === 'mp4' ? 'video' : 'image')
  return new Uint8Array(own.buffer, own.byteOffset, own.byteLength)
}
