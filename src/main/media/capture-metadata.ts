import { createHash } from 'node:crypto'
import { inflateSync } from 'node:zlib'
import { stickerKind } from '../../shared/stickers'
import { blank, boxes, noTimes, notesOf, unsay, within, type Box } from './boxes'
import { emptyLeftOver } from './film-left-over'
import { noPersonInMP3, noPersonInSong, noPersonInWAV } from './sound-metadata'

// #563: what goes out says nothing of where a picture or a video was made, and a video neither when nor with what device
// (iOS MorseVideoExportMetadata.swift, one rule for the three apps). A photo is drawn anew before it goes (chat-photo-worker.ts)
// and the Mac's video export writes no metadata of its source (native/morse-media); here is what goes out as it was picked.
// #622 (the user 12-23, contracts/622-place-out-of-files.md): a picture or a video chosen «파일로» says no place either. Telegram sends such a
// file as it is; here it differs on purpose.
// #958 · #959 (the user 12-25, the same contract's 덧 3 · 덧 4): nor when, with what or by whom it was made; a sound neither who bought it. What it
// looks and sounds like stays: its turn, its colours, an HDR picture's brightness, a song's own words. A RAW picture keeps its camera, which its colours
// are read by.
//
// Written over in place, in the copy that is sent: every box keeps its size, so nothing that points into the file moves (boxes.ts).
// What cannot be read in one piece goes as it is, and takes no other piece with it (덧 8).
function alone(run: () => void): void { try { run() } catch { /* broken: this piece goes as it is */ } }
// C2PA, the signed story of how a picture was made (덧 5): when and with what, in full. What is taken out here breaks its signature anyway, so it goes
// whole. In a boxed file it is a box named by this number.
const manifest = Buffer.from('d8fec3d61b0e483c92975828877ec481', 'hex')
function noManifest(bytes: Buffer, top: Box[]): void { for (const box of top) if (box.type === 'uuid' && bytes.subarray(box.body, box.body + 16).equals(manifest)) blank(bytes, box) }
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
// A picture file's own «meta» (handler «pict») is the picture itself.
const drawn = (bytes: Buffer, box: Box): boolean => box.type === 'meta' && bytes.subarray(box.body, Math.min(box.end, box.body + 32)).includes('pict')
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
export function leaveOutVideoMetadata(bytes: Buffer): boolean {
  const top = boxes(bytes, 0, bytes.length), media = top.filter(box => box.type === 'mdat')
  noManifest(bytes, top)
  for (const box of top) {
    const notes = box.type === 'meta' && !drawn(bytes, box)
    if (box.type === 'udta' || notes || (box.type === 'uuid' && bytes.subarray(box.body, box.body + 16).equals(adobeXMP))) blank(bytes, box)
    if (box.type !== 'moov') continue
    alone(() => leaveOutTracks(bytes, box, media, (_track, handler) => handler !== '' && handler !== 'vide' && handler !== 'soun'))
    for (const part of boxes(bytes, box.body, box.end)) {
      if (part.type === 'udta' || part.type === 'meta') blank(bytes, part)
      else if (part.type === 'mvhd') noTimes(bytes, part)
      else if (part.type === 'trak') {
        for (const note of boxes(bytes, part.body, part.end)) if (note.type === 'udta' || note.type === 'meta') blank(bytes, note)
        noTimes(bytes, within(bytes, part, 'tkhd')); noTimes(bytes, within(bytes, within(bytes, part, 'mdia'), 'mdhd'))
      }
    }
  }
  // #1253: nor what no track points to. False where that could not be told: the film goes as far as it was cleaned.
  let whole = false
  if (!top.some(box => drawn(bytes, box))) alone(() => { whole = emptyLeftOver(bytes) })
  return whole
}

// IPTC says where, when, with what, by whom and of whom, and what a program wrote of the picture: none of it is needed to show it, so all of it goes. In a
// TIFF it stands by itself (0x83bb) or among Photoshop's resources (0x8649, the one numbered 0x0404); in a JPEG among those, after «Photoshop 3.0».
function noPlaceInPhotoshop(bytes: Buffer): void {
  for (let at = 0; at + 12 <= bytes.length && bytes.toString('latin1', at, at + 4) === '8BIM';) {
    const size = at + 6 + (bytes[at + 6]! + 2 & ~1)
    if (size + 4 > bytes.length) return
    const from = size + 4, to = from + bytes.readUInt32BE(size)
    if (to > bytes.length) return
    if (bytes.readUInt16BE(at + 4) === 0x0404) bytes.fill(0, from, to)
    else if (bytes.readUInt16BE(at + 4) === 0x0422) alone(() => noPlaceInTIFF(bytes.subarray(from, to), 0))
    else if (bytes.readUInt16BE(at + 4) === 0x0424) noPlaceInWords(bytes.subarray(from, to))
    at = to + (to - from) % 2
  }
}
// A picture's EXIF. Each directory is a list of numbered entries; a value of more than four bytes lies elsewhere and is pointed to.
const valueSizes = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8]
interface Directory { at: number; count: number }
interface Entry { at: number; tag: number; type: number; count: number; size: number; value: number }
function tiff(bytes: Buffer, base: number) {
  const little = bytes[base] === 0x49, u16 = (at: number) => little ? bytes.readUInt16LE(at) : bytes.readUInt16BE(at), u32 = (at: number) => little ? bytes.readUInt32LE(at) : bytes.readUInt32BE(at)
  const directory = (offset: number): Directory | null => {
    const at = base + offset
    if (offset < 8 || at + 2 > bytes.length) return null
    const count = u16(at)
    return count && count <= 512 && at + 2 + count * 12 <= bytes.length ? { at, count } : null
  }
  const entries = (found: Directory): Entry[] => Array.from({ length: found.count }, (_, index) => {
    const at = found.at + 2 + index * 12, type = u16(at + 2), count = u32(at + 4), size = (valueSizes[type] ?? 0) * count
    return { at, tag: u16(at), type, count, size, value: size > 4 ? base + u32(at + 8) : at + 8 }
  })
  // The directories an entry points to, and the one that follows a directory.
  const points = (entry: Entry): number[] => [4, 13].includes(entry.type) && entry.value + Math.min(entry.count, 16) * 4 <= bytes.length ? Array.from({ length: Math.min(entry.count, 16) }, (_, index) => u32(entry.value + index * 4)) : []
  const next = (found: Directory): number => { const at = found.at + 2 + found.count * 12; return at + 4 <= bytes.length ? u32(at) : 0 }
  const write = (at: number, count: number): void => { if (little) bytes.writeUInt16LE(count, at); else bytes.writeUInt16BE(count, at) }
  return { u16, u32, directory, entries, points, next, write }
}
const takenTags = new Set([
  0x0132, 0x882a, 0x9003, 0x9004, 0x9010, 0x9011, 0x9012, 0x9290, 0x9291, 0x9292, 0xc71b, // when
  0x000b, 0x0131, 0x013c, 0xa432, 0xa433, 0xa434, 0xa435, 0xc68b, 0xcd41, // with what (a raw file's first name, C2PA)
  0x013b, 0x8298, 0x9211, 0x9c9d, 0xa420, 0xa430, 0xa431, 0xc62f, // by whom, and which one of all
  0xa437, 0xa438, 0xa439, 0xa43a, 0xa43b, 0xa43c, // EXIF 3's own: its photographer, its editor, the programs it went through
  0x010d, 0x010e, 0x011d, 0x4746, 0x4749, 0x9286, 0x9c9b, 0x9c9c, 0x9c9e, 0x9c9f, 0xa436 // what it says in words, which the person who sends it cannot see
])
const cameraTags = new Set([0x010f, 0x0110]), makerNote = 0x927c
// Of all an iPhone's own note holds, the two numbers that say how bright an HDR picture is (0x21, 0x30) stay: without them the picture is shown
// without its light (measured 12-25 with a made-up one: 5.8 times white, then 1.0).
function onlyBrightness(bytes: Buffer, entry: Entry): boolean {
  const note = bytes.subarray(entry.value, entry.value + entry.size), count = note.length > 16 && starts(note, 'Apple iOS\0') && note.toString('latin1', 12, 14) === 'MM' ? note.readUInt16BE(14) : 0
  const kept: Buffer[] = []
  for (let at = 16; at < 16 + count * 12 && at + 12 <= note.length; at += 12) {
    const from = note.readUInt32BE(at + 8)
    if ([0x21, 0x30].includes(note.readUInt16BE(at)) && [5, 10].includes(note.readUInt16BE(at + 2)) && note.readUInt32BE(at + 4) === 1 && from + 8 <= note.length) kept.push(Buffer.concat([note.subarray(at, at + 8), note.subarray(from, from + 8)]))
  }
  if (!kept.length || kept.length > 2 || 20 + kept.length * 20 > note.length) return false
  note.fill(0, 14); note.writeUInt16BE(kept.length, 14)
  kept.forEach((each, index) => { const at = 16 + index * 12, value = 20 + kept.length * 12 + index * 8; each.copy(note, at, 0, 8); note.writeUInt32BE(value, at + 8); each.copy(note, value, 8) })
  return true
}
// The directory of a place is emptied, its values written over.
function emptyDirectory(bytes: Buffer, base: number, offset: number): void {
  const { directory, entries } = tiff(bytes, base), place = directory(offset)
  if (!place) return
  for (const { size, value } of entries(place)) if (size > 4 && size <= 65536 && value + size <= bytes.length) bytes.fill(0, value, value + size)
  bytes.fill(0, place.at, place.at + 2 + place.count * 12)
}
// What is left out of a directory leaves no entry behind: those that stay close up, so nothing else in the file moves.
function noPlaceInTIFF(bytes: Buffer, base: number, raw = false): void {
  if (base + 8 > bytes.length) return
  const { u32, directory, entries, points, next, write } = tiff(bytes, base), seen = new Set<number>()
  // In the first list of a Panasonic's raw file 0x000b is the way the picture is packed, not the program's name (ExifTool's PanasonicRaw).
  const packed = (entry: Entry, first: boolean): boolean => first && entry.tag === 0x000b && starts(bytes.subarray(base), 'IIU\0')
  const clean = (offset: number, first: boolean): void => {
    const found = seen.has(offset) || seen.size >= 32 ? null : directory(offset)
    if (!found) return
    seen.add(offset)
    const list = entries(found), after = next(found)
    for (const entry of list) alone(() => {
      if (entry.tag === 0x83bb) bytes.fill(0, entry.value, entry.value + entry.size)
      else if (entry.tag === 0x8649) noPlaceInPhotoshop(bytes.subarray(entry.value, entry.value + entry.size))
      else if (entry.tag === 0x8825) for (const each of points(entry).slice(0, 1)) emptyDirectory(bytes, base, each)
      else if (entry.tag === 0x8769 || entry.tag === 0x014a) for (const each of points(entry)) clean(each, false)
    })
    // The small picture's own directory, and a RAW picture's further ones.
    if (first && after) clean(after, true)
    const out = new Set(list.filter(entry => (takenTags.has(entry.tag) && !packed(entry, first)) || (!raw && (cameraTags.has(entry.tag) || (entry.tag === makerNote && !onlyBrightness(bytes, entry))))))
    if (!out.size) return
    for (const { size, value } of out) if (size > 4 && value + size <= bytes.length) bytes.fill(0, value, value + size)
    const end = found.at + 2 + found.count * 12, tail = Math.min(4, bytes.length - end), kept = list.filter(entry => !out.has(entry)).map(entry => Buffer.from(bytes.subarray(entry.at, entry.at + 12)))
    const closed = Buffer.concat([...kept, bytes.subarray(end, end + tail)])
    write(found.at, kept.length); closed.copy(bytes, found.at + 2); bytes.fill(0, found.at + 2 + closed.length, end + tail)
  }
  clean(u32(base + 4), true)
}
// Whether a TIFF is a camera's RAW picture: its first bytes, or a directory of it that says so (DNG's version; what a pixel is: one colour of a sensor's;
// a way of packing that only cameras use: Sony, Nikon, Samsung, Pentax).
const cameraPacked = new Set([32767, 32769, 32770, 34713, 65535])
function isRaw(bytes: Buffer): boolean {
  if (!starts(bytes, 'II*\0') && !starts(bytes, 'MM\0*')) return true
  if (bytes.toString('latin1', 8, 10) === 'CR') return true
  const { u16, u32, directory, entries, points, next } = tiff(bytes, 0), offsets = [u32(4)]
  let parts = false, note = false
  for (let index = 0; index < offsets.length && index < 32; index++) {
    const found = directory(offsets[index]!)
    if (!found) continue
    for (const entry of entries(found)) {
      if (entry.tag === 0xc612 || (entry.tag === 0x0106 && [32803, 34892].includes(u16(entry.value))) || (entry.tag === 0x0103 && cameraPacked.has(u16(entry.value)))) return true
      if (entry.tag === 0x014a) parts = true
      if (entry.tag === makerNote) note = true
      if (entry.tag === 0x014a || entry.tag === 0x8769) offsets.push(...points(entry).filter(each => !offsets.includes(each)))
    }
    const after = next(found)
    if (after && !offsets.includes(after)) offsets.push(after)
  }
  return parts && note
}
// The pictures a RAW file carries beside its own (a Panasonic's, a Fujifilm's) have an EXIF each.
function noPlaceInRaw(bytes: Buffer): void {
  if (!starts(bytes, fujifilm)) alone(() => noPlaceInTIFF(bytes, 0, true))
  for (let at = bytes.indexOf('Exif\0\0', 0, 'latin1'); at >= 0; at = bytes.indexOf('Exif\0\0', at + 6, 'latin1')) {
    const end = at >= 4 && bytes[at - 4] === 0xff && bytes[at - 3] === 0xe1 ? at - 2 + bytes.readUInt16BE(at - 2) : 0
    if (end > at + 6 && end <= bytes.length) alone(() => noPlaceInTIFF(bytes.subarray(at + 6, end), 0, true))
  }
  noPlaceInXMP(bytes, rawValue)
}
const fujifilm = 'FUJIFILMCCD-RAW'
// Canon's boxed RAW: the first directory, the EXIF's and the place's stand in boxes of their own. Its timed notes hold the colours: only their time goes.
function noPlaceInCanonRaw(bytes: Buffer, top: Box[]): void {
  const media = top.filter(box => box.type === 'mdat'), movie = top.find(box => box.type === 'moov')
  for (const part of movie ? boxes(bytes, movie.body, movie.end) : []) {
    if (part.type === 'mvhd') noTimes(bytes, part)
    if (part.type === 'uuid') for (const each of boxes(bytes, part.body + 16, part.end)) alone(() => {
      const own = bytes.subarray(each.body, each.end)
      if (each.type === 'CMT1' || each.type === 'CMT2') noPlaceInTIFF(own, 0, true)
      else if (each.type === 'CMT4' && own.length >= 8) emptyDirectory(own, 0, tiff(own, 0).u32(4))
    })
    if (part.type !== 'trak') continue
    noTrackTimes(bytes, part)
    const table = tableOf(bytes, part), kinds = within(bytes, table, 'stsd')
    if (!kinds || !bytes.subarray(kinds.body, kinds.end).includes('CTMD')) continue
    for (const { from, to } of samples(bytes, table)) {
      if (!media.some(each => from >= each.body && to <= each.end)) continue
      for (let at = from; at + 12 <= to;) { const end = at + bytes.readUInt32LE(at); if (end < at + 12 || end > to) break; if (bytes.readUInt16LE(at + 4) === 1) bytes.fill(0, at + 12, end); at = end }
    }
  }
  noPlaceInXMP(bytes, rawValue)
}
// The same in its XMP, a piece of XML text: what names a place gives way to as many spaces. A drone writes its own names
// (drone-dji:GpsLatitude); a name may hold its words inside further tags.
const placeNames = '(?:photoshop:(?:City|State|Country)|Iptc4xmpCore:(?:Location|CountryCode)|Iptc4xmpExt:(?:City|Sublocation|ProvinceState|CountryName|CountryCode|WorldRegion|LocationName|LocationId)|(?<![\\w-])[\\w-]+:(?:G[Pp][Ss]\\w*|Latitude|Longt?itude))'
// When, with what and by whom, as the EXIF's own list; what its programs did to it (xmpMM), which names the original; and what it says in words: its title,
// its text, its keywords, the names of the faces in it. What shows it stays: HDR, a photo that moves (Container, Item, GCamera), a round one (GPano).
const takenNames = [
  '(?:xmp|xap):(?:CreateDate|ModifyDate|MetadataDate|CreatorTool|Label|Rating)|dcterms:provenance',
  '(?<![\\w:-])(?:dc|photoshop|Iptc4xmpCore|Iptc4xmpExt|lr|mwg-rs|mwg-kw|MP|MPRI|MPReg|MicrosoftPhoto\\w*|digiKam|acdsee|xmpRights|xapRights|xmpMM|xapMM|stEvt|stRef|xmpDM|creatorAtom):[\\w-]+',
  '(?:exif|exifEX|tiff|aux):(?:Lens\\w*|ImageUniqueID|ImageNumber|ImageDescription|UserComment|DocumentName|PageName|ImageTitle|Photographer|ImageEditor|CameraFirmware|\\w+Software)',
  // By whatever program's name: a drone's, a depth photo's, a round one's say it too.
  '(?<![\\w-])[\\w-]+:(?:DateTime\\w*|OffsetTime\\w*|Sub[Ss]ec\\w*|(?:First|Last)PhotoDate|(?:Stitching|Capture)?Software|HostComputer|Firmware|Artist|Copyright|\\w*OwnerName|(?:Body|Lens|Camera|Drone|Device)?(?:Make|Maker|Manufacturer|Model)|\\w*SerialNumber|RawFileName|(?:Camera)?BurstI[Dd]|\\w*[Mm]aker_?[Nn]ote)'
].join('|')
// name="…" · <name>…</name> · <name …/>, a name's words possibly inside further tags.
const said = (names: string): RegExp => new RegExp(`${names}\\s*=\\s*(?:"[^"]*"|'[^']*')|<(${names})(?:\\s[^>]*[^/>])?>[\\s\\S]*?</\\1>|<${names}(?:\\s[^>]*)?/>`, 'g')
// A RAW picture's names the camera as its EXIF does.
const anyValue = said(`(?:${placeNames}|${takenNames})`), rawValue = said(`(?!tiff:(?:Make|Model)\\b)(?:${placeNames}|${takenNames})`)
const withoutWords = (words: string, out: RegExp): string => words.replace(out, all => ' '.repeat(all.length))
function noPlaceInWords(bytes: Buffer, out = anyValue): boolean {
  const before = bytes.toString('latin1'), after = withoutWords(before, out)
  if (after !== before) bytes.write(after, 0, 'latin1')
  return after !== before
}
function noPlaceInXMP(bytes: Buffer, out = anyValue): void {
  // Its RDF alone is an XMP as well.
  for (const [open, close] of [['<x:xmpmeta', '</x:xmpmeta>'], ['<rdf:RDF', '</rdf:RDF>']] as const) for (let start = bytes.indexOf(open, 0, 'latin1'); start >= 0; start = bytes.indexOf(open, start + 1, 'latin1')) {
    const end = bytes.indexOf(close, start, 'latin1')
    if (end < 0) break
    noPlaceInWords(bytes.subarray(start, end), out)
  }
}
const starts = (bytes: Buffer, mark: string): boolean => bytes.length >= mark.length && bytes.toString('latin1', 0, mark.length) === mark
// A JPEG, piece by piece up to its picture; then the pictures (a phone's second one) and the film (a live photo's) that follow it.
const extended = 'http://ns.adobe.com/xmp/extension/\0'
function noPlaceInJPEG(bytes: Buffer, whole = false): void {
  const long: { offset: number; words: Buffer }[] = [], signed = new Set<number>()
  let at = 2, over = false, drawing = !whole
  while (at + 4 <= bytes.length && !over) {
    // What stands between two pieces before the picture and belongs to neither is passed over, as every reader does (libjpeg's next_marker). Only of the
    // file's own picture: further on it may be a film's bytes.
    if (bytes[at] !== 0xff) { if (drawing) break; at = bytes.indexOf(0xff, at); if (at < 0) break; continue }
    const marker = bytes[at + 1]!
    if (marker === 0xff) { at++; continue }
    if (!drawing && (marker <= 0x01 || (marker >= 0xd0 && marker <= 0xd8))) { at += 2; continue }
    if (marker === 0xd9) { over = true; break }
    const end = at + 2 + bytes.readUInt16BE(at + 2)
    if (end > bytes.length || end < at + 4) break
    const part = bytes.subarray(at + 4, end)
    alone(() => {
      if (marker === 0xe1 && starts(part, 'Exif\0\0')) noPlaceInTIFF(part.subarray(6), 0)
      else if (marker === 0xe1 && starts(part, 'http://ns.adobe.com/xap/1.0/\0')) noPlaceInWords(part.subarray(29))
      else if (marker === 0xe1 && starts(part, extended) && part.length > 75) long.push({ offset: part.readUInt32BE(71), words: part.subarray(75) })
      else if (marker === 0xed && starts(part, 'Photoshop 3.0\0')) noPlaceInPhotoshop(part.subarray(14))
      else if (marker === 0xe5 && starts(part, 'ssuniqueid\0')) part.fill(0, 11) // an older Samsung's
      else if ((marker === 0xe6 && starts(part, 'GoPro\0')) || (marker === 0xec && !starts(part, 'Ducky'))) part.fill(0) // a GoPro's own notes; an old camera's page of words
      else if (marker === 0xfe) part.fill(0) // a comment
      // Cut into pieces, all of one number; only the first names itself. Another box here (a JPEG XT's further layer) stays.
      else if (marker === 0xeb && starts(part, 'JP') && part.toString('latin1', 12, 16) === 'jumb') {
        if (part.readUInt32BE(4) === 1 && part.includes('c2pa')) signed.add(part.readUInt16BE(2))
        if (signed.has(part.readUInt16BE(2))) part.fill(0)
      }
    })
    at = end
    if (marker === 0xda) drawing = true
    // The picture's own data runs to the next mark that is neither a stuffed byte nor a restart.
    if (marker === 0xda) while (at + 1 < bytes.length) {
      at = bytes.indexOf(0xff, at)
      if (at < 0) return void noPlaceInLong(bytes, long)
      const next = bytes[at + 1]
      if (next !== undefined && next !== 0 && next !== 0xff && (next < 0xd0 || next > 0xd7)) break
      at += next === 0xff ? 1 : 2
    }
  }
  alone(() => noPlaceInLong(bytes, long))
  if (!over) return
  const rest = bytes.subarray(at + 2), film = rest.indexOf('ftyp', 0, 'latin1') - 4
  if (film >= 0) alone(() => noPlaceInMovie(rest.subarray(film)))
  // The film's own bytes may by chance begin like a picture: only what stands before it and behind it is one.
  const parts = film >= 0 ? boxes(rest, film, rest.length) : [], other = parts.findIndex(box => !/^[ -~\xa9]{4}$/.test(box.type)), behind = parts[(other < 0 ? parts.length : other) - 1]?.end ?? rest.length
  for (const part of film >= 0 ? [rest.subarray(0, film), rest.subarray(behind)] : [rest]) { const picture = part.indexOf(Buffer.from([0xff, 0xd8, 0xff])); if (picture >= 0) alone(() => noPlaceInJPEG(part.subarray(picture))) }
  alone(() => noTrailer(rest))
}
// What a Samsung phone writes last says when, and in which country it was; behind a picture edited there, the way to the one it was made from. Its blocks
// are called by a list at the end («SEFH» … «SEFT»): how far before the list each begins, and how long it is.
function noTrailer(bytes: Buffer): void {
  for (const name of ['Image_UTC_Data', 'MCC_Data']) for (let at = bytes.indexOf(name, 0, 'latin1'); at >= 0; at = bytes.indexOf(name, at + 1, 'latin1')) {
    for (let digit = at + name.length; digit < bytes.length && bytes[digit]! >= 0x30 && bytes[digit]! <= 0x39; digit++) bytes[digit] = 0x30
  }
  const last = bytes.lastIndexOf('SEFT', bytes.length, 'latin1'), list = last >= 16 ? last - 4 - bytes.readUInt32LE(last - 4) : -1
  if (list < 0 || bytes.toString('latin1', list, list + 4) !== 'SEFH') return
  for (let row = list + 12, left = bytes.readUInt32LE(list + 8); left > 0 && row + 12 <= last - 4; left--, row += 12) {
    const from = list - bytes.readUInt32LE(row + 4), to = from + bytes.readUInt32LE(row + 8)
    if (from < 0 || to > list || to < from + 8) continue
    const words = from + 8 + bytes.readUInt32LE(from + 4)
    if (words <= to && /Re_?Edit/i.test(bytes.toString('latin1', from + 8, words))) bytes.fill(0x20, words, to)
  }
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
// A PNG: its EXIF and its XMP. What is pressed small cannot be written over inside, so all of it goes when it says one of these, as do its own time and
// every word it carries but an old way of saying its colours: the piece stays, of a kind nothing reads.
const pngColour = /^Raw profile type ic[cm]\0/i
function noPlaceInPNG(bytes: Buffer): void {
  for (let at = 8; at + 12 <= bytes.length;) {
    const end = at + 12 + bytes.readUInt32BE(at)
    if (end > bytes.length) return
    const type = bytes.toString('latin1', at + 4, at + 8), part = bytes.subarray(at + 8, end - 4), before = Buffer.from(['eXIf', 'iTXt', 'tEXt', 'zTXt', 'tIME'].includes(type) ? part : [])
    if (type === 'eXIf') alone(() => noPlaceInTIFF(part, 0))
    else if (type === 'caBX') { bytes.write('frEe', at + 4, 'latin1'); part.fill(0); bytes.writeUInt32BE(crc32(bytes.subarray(at + 4, end - 4)), end - 4) }
    else if (type === 'iTXt' && starts(part, 'XML:com.adobe.xmp\0')) {
      if (part[18] !== 1) noPlaceInWords(part.subarray(20))
      else {
        const words = part.indexOf(0, part.indexOf(0, 20) + 1) + 1
        let told = true
        try { const text = inflateSync(part.subarray(words), { maxOutputLength: 16 * 1024 * 1024 }).toString('latin1'); told = withoutWords(text, anyValue) !== text } catch { /* what cannot be read is not sent */ }
        if (told) { bytes.write('frEe', at + 4, 'latin1'); part.fill(0) }
      }
    } else if (type === 'tIME' || (['tEXt', 'zTXt', 'iTXt'].includes(type) && !pngColour.test(part.toString('latin1', 0, 90)))) { bytes.write('frEe', at + 4, 'latin1'); part.fill(0) }
    if (before.length && !before.equals(part)) bytes.writeUInt32BE(crc32(bytes.subarray(at + 4, end - 4)), end - 4)
    at = end
  }
}
function noPlaceInWebP(bytes: Buffer): void {
  for (let at = 12; at + 8 <= bytes.length;) {
    const type = bytes.toString('latin1', at, at + 4), length = bytes.readUInt32LE(at + 4), part = bytes.subarray(at + 8, at + 8 + length)
    if (part.length < length) return
    if (type === 'EXIF') alone(() => noPlaceInTIFF(starts(part, 'Exif\0\0') ? part.subarray(6) : part, 0))
    else if (type === 'XMP ') noPlaceInWords(part)
    else if (type === 'C2PA') { bytes.write('JUNK', at, 'latin1'); part.fill(0) }
    at += 8 + length + length % 2
  }
}
// An MP4 or MOV sent as a file: what its notes say of the place, the moment, the device and the person, its times, and what runs beside its picture
// and says the place. A song's is the same kind of file (M4A) and has rules of its own (sound-metadata.ts).
const placeKey = /location|gps|coordinate/i
const placeSaid = /(?:GPS|HOME)\s*[:(=]\s*[-+]?\d|(?:lat(?:itude)?|lon(?:g(?:t?itude)?)?)\s*[:=\]]?\s*[-+]?\d{1,3}\.\d|[-+]\d{1,2}\.\d{3,}[-+]\d{1,3}\.\d{3,}|-?\d{1,3}\.\d{4,}\s*[,; ]\s*-?\d{1,3}\.\d{4,}|\$G[A-Z](?:RMC|GGA|GLL),/i
// The notes a player shows stay, but for what they say in words or of a person; a maker's own (a Samsung's, a GoPro's) and all else go.
const shown = /^(?:chpl|free|skip|covr|albm|gnre|\u00a9(?:alb|gen|wrt|lyr|trk|grp))$/
const takenItems = /^(?:[\u00a9@](?:xyz|mak|mod|swr|day)|\u00a9(?:too|enc|aut|cpy|nam|cmt|des|inf|key|ART)|aART|desc|ldes|keyw|titl|dscp|kywd|perf|cprt|loci|auth|manu|modl|date|cmid|cmnm|smta|saut|apID|ownr|purd|cnID|akID|atID|cmID|geID|plID|sfID|xid )$/
const freeItems = /(?:iTunSMPB|iTunNORM|replaygain_\w+|LYRICS|ARTISTS|LABEL|ISRC)$/i
const takenKey = /(?:^|[._-])(?:creation_?(?:date|time)|date|make|model|manufacturer|software|author|copyright|encoder|encoded_by|identifier|utc_offset|owner|serial\w*|firmware\w*|title|description|comments?|keywords?|displayname|information|artist|performer)$|camera|\blens|^com\.(?:android|samsung|xiaomi|oplus|huawei|vivo)\./i
// Whether it could be read: a film's notes are looked at one by one, so one that says a place takes no other with it (#666).
function noPlaceInNotes(bytes: Buffer, notes: Box): boolean {
  if (notes.type === 'udta') {
    for (const note of boxes(bytes, notes.body, notes.end)) {
      if (note.type === 'meta' && noPlaceInNotes(bytes, note)) continue
      if (!(note.type === 'meta' || shown.test(note.type)) || bytes.subarray(note.body, note.end).includes('GPS')) blank(bytes, note)
    }
    return true
  }
  const told = notesOf(bytes, notes)
  // A Sony camera's are a page of XML of its own.
  for (const box of told.inside) if (box.type === 'xml ' || box.type === 'bxml') blank(bytes, box)
  if (!told.items) return false
  for (const item of told.items) {
    const called = boxes(bytes, item.body, item.end).find(box => box.type === 'name') ?? told.keys?.[bytes.readUInt32BE(item.start + 4) - 1], name = called ? bytes.toString('latin1', called.body, called.end) : ''
    if (takenItems.test(item.type) || (item.type === '----' ? !freeItems.test(name) : takenKey.test(name)) || placeKey.test(name) || (item.type !== 'covr' && placeSaid.test(bytes.toString('latin1', item.body, Math.min(item.end, item.body + 65536))))) unsay(bytes, told, item)
  }
  return true
}
function saysPlace(bytes: Buffer, track: Box, handler: string): boolean {
  if (['vide', 'soun', 'tmcd', 'hint', 'auxv', 'pict', ''].includes(handler)) return false
  const table = tableOf(bytes, track), kinds = within(bytes, table, 'stsd'), kind = kinds ? bytes.toString('latin1', kinds.body, kinds.end) : ''
  // An iPhone's timed notes name what they hold; a camera's own (GoPro, DJI, Sony) are not read, and hold its place.
  if (handler === 'meta') return !kind.includes('mebx') || placeKey.test(kind)
  if (/gpmd|camm|djmd|dbgi|rtmd/.test(kind)) return true
  return samples(bytes, table).some(({ from, to }) => placeSaid.test(bytes.toString('latin1', from, Math.min(to, from + 65536)).replaceAll('\0', '')))
}
function noPlaceInMovie(bytes: Buffer, inPicture = true): void {
  const top = boxes(bytes, 0, bytes.length), media = top.filter(box => box.type === 'mdat'), movie = top.find(box => box.type === 'moov')
  for (const box of top) if (box.type === 'moov') alone(() => leaveOutTracks(bytes, box, media, (track, handler) => saysPlace(bytes, track, handler)))
  const kinds = movie ? boxes(bytes, movie.body, movie.end).filter(box => box.type === 'trak').map(track => handlerOf(bytes, track)) : []
  if (/^M4[ABP] $/.test(bytes.toString('latin1', 8, 12)) || (kinds.includes('soun') && !kinds.includes('vide') && !top.some(box => drawn(bytes, box)))) return noPersonInSong(bytes, top, placeSaid)
  for (const box of top) {
    if (box.type === 'udta' || (box.type === 'meta' && !drawn(bytes, box))) alone(() => void noPlaceInNotes(bytes, box))
    if (box.type === 'moov') for (const part of boxes(bytes, box.body, box.end)) alone(() => {
      if (part.type === 'udta' || part.type === 'meta') noPlaceInNotes(bytes, part)
      else if (part.type === 'mvhd') noTimes(bytes, part)
      else if (part.type === 'trak') { for (const note of boxes(bytes, part.body, part.end)) if (note.type === 'udta' || note.type === 'meta') noPlaceInNotes(bytes, note); noTrackTimes(bytes, part) }
    })
  }
  noPlaceInXMP(bytes)
  if (!top.some(box => drawn(bytes, box))) alone(() => void emptyLeftOver(bytes, inPicture)) // #1253
}
const noTrackTimes = (bytes: Buffer, track: Box): void => { noTimes(bytes, within(bytes, track, 'tkhd')); noTimes(bytes, within(bytes, within(bytes, track, 'mdia'), 'mdhd')) }
// What a program wrote into a GIF stands in a block of its own, cut into pieces of 255 at most with each one's length before it. So it is read joined
// and put back piece by piece: a length written over costs the file its pictures, and a name cut in two is not found. Adobe's XMP alone stands
// there uncut, before a tail that ends the block (XMP specification part 3, 1.1.2). ImageMagick's copies of a photo's notes go whole.
function noPlaceInGIF(bytes: Buffer): void {
  for (const program of ['XMP DataXMP', 'C2PA_GIF', 'MGKIPTC0000', 'MGK8BIM0000']) for (let at = bytes.indexOf(`!\xff\x0b${program}`, 0, 'latin1'); at >= 0; at = bytes.indexOf(`!\xff\x0b${program}`, at + 14, 'latin1')) {
    const from = at + 14, xmp = program === 'XMP DataXMP'
    if (xmp && /^[\t\n\r ]*(?:\xef\xbb\xbf)?[\t\n\r ]*<[?!\w]/.test(bytes.toString('latin1', from, from + 16))) {
      const tail = bytes.indexOf('\x01\xff\xfe\xfd', from, 'latin1'), end = bytes.indexOf(0, from)
      noPlaceInWords(bytes.subarray(from, tail >= 0 && (end < 0 || tail < end) ? tail : end >= 0 ? end : bytes.length)); continue
    }
    const pieces: Buffer[] = []
    for (let piece = from; piece < bytes.length && bytes[piece]; piece += 1 + bytes[piece]!) pieces.push(bytes.subarray(piece + 1, piece + 1 + bytes[piece]!))
    if (!xmp) { for (const piece of pieces) piece.fill(0); continue }
    const whole = Buffer.concat(pieces)
    if (!noPlaceInWords(whole)) continue
    let read = 0
    for (const piece of pieces) { whole.copy(piece, 0, read, read + piece.length); read += piece.length }
  }
  // Its comments: only two bytes begin one, which a picture's own data may hold as well, so the file is walked block by block.
  for (let at = 13 + (bytes[10]! & 0x80 ? 3 << (bytes[10]! & 7) + 1 : 0); at + 2 < bytes.length && (bytes[at] === 0x21 || bytes[at] === 0x2c);) {
    const comment = bytes[at] === 0x21 && bytes[at + 1] === 0xfe
    let piece = bytes[at] === 0x21 ? at + 2 : at + 11 + (bytes[at + 9]! & 0x80 ? 3 << (bytes[at + 9]! & 7) + 1 : 0)
    for (; piece < bytes.length && bytes[piece]; piece += 1 + bytes[piece]!) if (comment) bytes.fill(0, piece + 1, Math.min(bytes.length, piece + 1 + bytes[piece]!))
    at = piece + 1
  }
}
// A picture, a video or a sound that goes as a file. What it is, is read from its first bytes: a document is not touched, and what cannot be
// followed (cut short, broken) goes as it is.
export function leaveOutPlace(bytes: Buffer): void {
  try {
    if (starts(bytes, '\xff\xd8\xff')) return noPlaceInJPEG(bytes, true)
    if (starts(bytes, '\x89PNG\r\n\x1a\n')) return noPlaceInPNG(bytes)
    if (starts(bytes, 'RIFF') && bytes.toString('latin1', 8, 12) === 'WEBP') return noPlaceInWebP(bytes)
    if (starts(bytes, 'GIF8')) return noPlaceInGIF(bytes)
    // A song begins with its notes or with its sound at once; what begins with 0xff 0xfe is a text in UTF-16.
    if (starts(bytes, 'ID3') || (bytes[0] === 0xff && (bytes[1]! & 0xe0) === 0xe0 && bytes[1] !== 0xfe)) return noPersonInMP3(bytes)
    if (/^(?:RIFF|RF64|BW64)....WAVE$/s.test(bytes.toString('latin1', 0, 12))) return noPersonInWAV(bytes)
    if (starts(bytes, fujifilm)) return noPlaceInRaw(bytes)
    const intel = Buffer.from('II*\0', 'latin1'), motorola = Buffer.from('MM\0*', 'latin1'), boxed = bytes.length >= 16 && bytes.toString('latin1', 4, 8) === 'ftyp'
    const top = boxed || /^(?:moov|mdat|wide|free|skip|pnot)$/.test(bytes.toString('latin1', 4, 8)) ? boxes(bytes, 0, bytes.length) : []
    noManifest(bytes, top)
    if (boxed && bytes.toString('latin1', 8, 12) === 'crx ') return noPlaceInCanonRaw(bytes, top)
    // A picture that moves (an AVIF's or a HEIC's row of them) is both.
    if (top.some(box => box.type === 'moov')) { alone(() => noPlaceInMovie(bytes, false)); if (!top.some(box => drawn(bytes, box))) return }
    if (!boxed && !['II*\0', 'MM\0*', 'IIRO', 'IIRS', 'MMOR', 'IIU\0'].some(mark => starts(bytes, mark))) return
    // The EXIF of a boxed picture (HEIC, AVIF) lies where its item table says; its own first bytes are found without reading the table.
    if (!boxed) return isRaw(bytes) ? noPlaceInRaw(bytes) : void (alone(() => noPlaceInTIFF(bytes, 0)), noPlaceInXMP(bytes))
    for (const mark of [intel, motorola]) for (let at = bytes.indexOf(mark); at >= 0; at = bytes.indexOf(mark, at + 1)) { const from = at; alone(() => noPlaceInTIFF(bytes, from)) }
    // A HEIC's own words and times (udes, crtt, mdft) are emptied where they stand: a picture's properties are called by their number.
    const items = top.find(box => box.type === 'meta'), own = items && within(bytes, within(bytes, { ...items, body: items.body + 4 }, 'iprp'), 'ipco')
    for (const each of own ? boxes(bytes, own.body, own.end) : []) if (/^(?:udes|crtt|mdft)$/.test(each.type)) bytes.fill(0, each.body, each.end)
    // A live photo's film.
    for (const box of top) if (box.type === 'mpvd') alone(() => noPlaceInMovie(bytes.subarray(box.body, box.end)))
    alone(() => noTrailer(bytes)); noPlaceInXMP(bytes)
  } catch { /* broken: it goes as it is */ }
}
// What this window records (a voice message, a video message) says when by the encoder's own clock, nothing else (measured 12-25, Chromium 156).
export function recordedToSend(bytes: Uint8Array): Uint8Array {
  const own = Buffer.from(bytes)
  leaveOutVideoMetadata(own)
  return new Uint8Array(own.buffer, own.byteOffset, own.byteLength)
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
