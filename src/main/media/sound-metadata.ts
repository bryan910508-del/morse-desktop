import { blank, boxes, noTimes, notesOf, unsay, type Box } from './boxes'

// #959 (contracts/622-place-out-of-files.md 덧 4 · 덧 7): a sound sent as a file does not say when, where or on what it was recorded, with what program, or who
// bought it. A song stays a song: its title, artist, album, turn, words and cover stay, and its year where that is all a date says. What else a file may
// hold has no end of names (a shop writes the buyer's address into a field of its own), so what stays is named here, not what goes: the same names as
// Android's SoundNotes.kt. Written over in place; the sound stays where it was. A FLAC, an Ogg, a CAF, an AIFF or an AMR goes as it is (덧 5).
const list = (words: string): Set<string> => new Set(words.split(' '))
// ID3's names, then the older kind's of three letters.
const frames = list('TIT1 TIT2 TIT3 TPE1 TPE2 TPE3 TPE4 TALB TRCK TPOS TCON TCOM TEXT TOLY TOPE TOAL TLAN TBPM TKEY TLEN TCMP TSOA TSOP TSOT TSO2 TSOC TSST TSRC TPUB TCOP MVNM MVIN USLT SYLT SYTC APIC RVA2 EQU2 RVAD EQUA TDLY ETCO MLLT CHAP CTOC '
  + 'TT1 TT2 TT3 TP1 TP2 TP3 TP4 TAL TRK TPA TCO TCM TXT TOL TOA TOT TLA TBP TKE TLE TCP TSA TSP TST TS2 TSC TRC TPB TCR ULT SLT STC PIC RVA EQU TDY ETC MLL')
const frameYears = list('TYER TDRC TDRL TDOR TORY TYE TOR')
// APE's and QuickTime's names, without their blanks, lines and capitals.
const words = list('title subtitle artist artists performer album albumartist tracknumber track totaltracks tracktotal discnumber disc totaldiscs disctotal genre composer lyricist conductor lyrics unsyncedlyrics syncedlyrics language isrc bpm keysignature timesignature '
  + 'compilation work movement movementname metadatablockpicture coverart coverartmime coverartfront artwork titlesort artistsort albumsort albumartistsort composersort replaygaintrackgain replaygaintrackpeak replaygainalbumgain replaygainalbumpeak r128trackgain r128albumgain approximatedurationinseconds')
const years = list('year date originaldate originalyear recordeddate')
const plainName = (name: string): string => name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
// A song's year is its own; a day or an hour is when it was recorded or bought.
const onlyYear = (said: string): boolean => /^\d{4}$/.test(said.replace(/[^ -~]/g, '').trim())

// MP3 and AAC: ID3v2 before the sound, ID3v1 and APE behind it.
export function noPersonInMP3(bytes: Buffer): void {
  let at = 0
  while (at + 10 < bytes.length && bytes.toString('latin1', at, at + 3) === 'ID3') at = noPersonInID3(bytes, at)
  if (bytes.toString('latin1', at, at + 4) === 'fLaC') return
  let end = bytes.length
  if (end - 128 >= at && bytes.toString('latin1', end - 128, end - 125) === 'TAG') {
    end -= 128
    if (!onlyYear(bytes.toString('latin1', end + 93, end + 97))) bytes.fill(0, end + 93, end + 97)
    bytes.fill(0, end + 97, end + (bytes[end + 125] === 0 && bytes[end + 126] !== 0 ? 125 : 127))
  }
  if (end - 32 < at || bytes.toString('latin1', end - 32, end - 24) !== 'APETAGEX') return
  for (let item = end - bytes.readUInt32LE(end - 20); item >= at && item + 9 < end - 32;) {
    const length = bytes.readUInt32LE(item), value = bytes.indexOf(0, item + 8) + 1
    if (!value || value + length > end - 32) return
    const name = plainName(bytes.toString('latin1', item + 8, value - 1))
    if (!words.has(name) && !(years.has(name) && onlyYear(bytes.toString('latin1', value, value + Math.min(length, 16))))) bytes.fill(0x20, value, value + length)
    item = value + length
  }
}
// The frames that stay move together and the room of the others becomes the tag's own padding, so the sound begins where it did. The end of the tag.
function noPersonInID3(bytes: Buffer, at: number): number {
  const version = bytes[at + 3]!, flags = bytes[at + 5]!, room = ((bytes[at + 6]! & 127) << 21 | (bytes[at + 7]! & 127) << 14 | (bytes[at + 8]! & 127) << 7 | bytes[at + 9]! & 127) + (version === 4 && flags & 0x10 ? 10 : 0), end = at + 10 + room
  if (version < 2 || version > 4 || end > bytes.length) return bytes.length
  // An older tag hides what looks like sound behind a 0 after each 0xff; a newer one does it frame by frame, and says so in each.
  const whole = bytes.subarray(at + 10, end), tag = version < 4 && flags & 0x80 ? Buffer.from(whole.filter((byte, index) => byte !== 0 || index === 0 || whole[index - 1] !== 0xff)) : Buffer.from(whole)
  const long = version === 2 ? 3 : 4, head = version === 2 ? 6 : 10
  const safe = (from: number): number => from + 4 > tag.length ? tag.length : tag[from]! * 0x200000 + tag[from + 1]! * 0x4000 + tag[from + 2]! * 0x80 + tag[from + 3]!
  const named = (from: number): boolean => from + head <= tag.length && /^[A-Z0-9]+$/.test(tag.toString('latin1', from, from + long)), follows = (from: number): boolean => from === tag.length || tag[from] === 0 || named(from)
  const stays: Buffer[] = []
  let next = version > 2 && flags & 0x40 ? version === 3 ? tag.length < 4 ? tag.length : 4 + tag.readUInt32BE(0) : safe(0) : 0
  while (named(next)) {
    const plain = version === 2 ? tag.readUIntBE(next + 3, 3) : tag.readUInt32BE(next + 4), body = next + head, name = tag.toString('latin1', next, next + long)
    let to = body + (version === 4 ? safe(next + 4) : plain)
    // iTunes writes a newer tag with the older kind's lengths.
    if (version === 4 && !follows(to) && follows(body + plain)) to = body + plain
    if (to > tag.length) break
    const said = tag.toString('latin1', body, Math.min(to, body + 64))
    // Where a song begins and ends within its first and last piece, in numbers, stays: without it songs do not follow each other closely.
    if (to > body && (frames.has(name) || (frameYears.has(name) && onlyYear(said.slice(0, 16))) || (/^COMM?$/.test(name) && said.replaceAll('\0', '').includes('iTunSMPB')))) stays.push(tag.subarray(next, to))
    next = to
  }
  bytes[at + 5] = version === 4 ? flags & 0x80 : 0
  for (let index = 0; index < 4; index++) bytes[at + 6 + index] = room >> 21 - index * 7 & 127
  bytes.fill(0, at + 10, end); Buffer.concat(stays).copy(bytes, at + 10)
  return end
}

const wave = new Set(['fmt ', 'data', 'fact', 'ds64', 'wavl', 'cue ', 'smpl', 'inst', 'JUNK', 'junk', 'PAD ', 'FLLR']), waveWords = list('INAM IART IPRD ITRK IPRT IGNR IMUS IWRI ILNG')
// A WAV. The sound of a story is nothing but its sound (덧 5): «alone».
export function noPersonInWAV(bytes: Buffer, alone = false): void {
  const wide = bytes.toString('latin1', 0, 4) !== 'RIFF' && bytes.length >= 36 ? bytes.readUInt32LE(28) + bytes.readUInt32LE(32) * 0x100000000 : -1
  for (let at = 12; at + 8 <= bytes.length;) {
    const type = bytes.toString('latin1', at, at + 4), told = bytes.readUInt32LE(at + 4), length = told === 0xffffffff && type === 'data' && wide >= 0 ? wide : told, body = at + 8, end = body + length
    if (end > bytes.length) return
    const part = bytes.subarray(body, end)
    if (type === 'LIST' && !alone && part.toString('latin1', 0, 4) === 'INFO') {
      for (let item = 4; item + 8 <= length;) {
        const name = part.toString('latin1', item, item + 4), to = item + 8 + part.readUInt32LE(item + 4)
        if (to > length) break
        if (!waveWords.has(name) && !(name === 'ICRD' && onlyYear(part.toString('latin1', item + 8, Math.min(to, item + 24))))) part.fill(0, item + 8, to)
        item = to + to % 2
      }
    } else if (/^id3 $/i.test(type) && !alone && part.length > 10 && part.toString('latin1', 0, 3) === 'ID3') noPersonInID3(part, 0)
    else if (!wave.has(type)) { bytes.write('JUNK', at, 'latin1'); part.fill(0) }
    at = end + length % 2
  }
}

// An M4A, or a film's file with a sound alone.
const played = list('ftyp styp mdat free skip wide pdin moof mfra sidx ssix prft emsg'), titles = list('\u00a9nam titl sonm')
const song = new Set([...titles, ...list('\u00a9ART aART \u00a9alb \u00a9wrt \u00a9gen gnre trkn disk \u00a9trk \u00a9lyr covr cpil pgap tmpo soar soaa soal soco \u00a9grp \u00a9wrk \u00a9mvn \u00a9mvi \u00a9mvc shwm rtng perf albm chpl free skip')])
export function noPersonInSong(bytes: Buffer, top: Box[], saysPlace: RegExp): void {
  // Voice Memos names a recording after where it was made.
  const memo = top.some(box => box.type !== 'mdat' && /VoiceMemos|voice-memo/.test(bytes.toString('latin1', box.body, box.end)))
  const stays = (box: Box): boolean => song.has(box.type) && !(memo && titles.has(box.type)) && (box.type === 'covr' || !saysPlace.test(bytes.toString('latin1', box.body, Math.min(box.end, box.body + 65536))))
  const each = (box: Box): void => {
    if (/^(?:moov|trak|mdia|minf|stbl)$/.test(box.type)) boxes(bytes, box.body, box.end).forEach(each)
    else if (/^(?:mvhd|tkhd|mdhd)$/.test(box.type)) noTimes(bytes, box)
    // A song from the iTunes Store has its buyer's name beside its sound's own description.
    else if (box.type === 'stsd') { for (const kind of boxes(bytes, box.body + 8, box.end)) for (const head of [28, 44, 64]) { const buyer = kind.body + head < kind.end ? boxes(bytes, kind.body + head, kind.end).find(part => part.type === 'pinf') : undefined; if (buyer) blank(bytes, buyer) } }
    else if (box.type === 'udta') { for (const note of boxes(bytes, box.body, box.end)) if (note.type === 'meta') each(note); else if (!stays(note)) blank(bytes, note) }
    else if (box.type === 'uuid') blank(bytes, box)
    else if (box.type === 'meta') {
      const notes = notesOf(bytes, box), first = (item: Box): string => { const value = boxes(bytes, item.body, item.end).find(part => part.type === 'data'); return value ? bytes.toString('latin1', value.body + 8, Math.min(value.end, value.body + 24)) : '' }
      for (const item of notes.items ?? []) {
        const key = notes.keys?.[bytes.readUInt32BE(item.start + 4) - 1], name = key ? plainName(bytes.toString('latin1', key.body, key.end).split('.').at(-1)!) : ''
        const kept = key ? (words.has(name) && !(memo && name === 'title')) || (years.has(name) && onlyYear(first(item)))
          : item.type === '----' ? bytes.subarray(item.body, item.end).includes('iTunSMPB') : item.type === '\u00a9day' ? onlyYear(first(item)) : stays(item)
        if (!kept) unsay(bytes, notes, item)
      }
      for (const part of notes.inside) if (!/^(?:hdlr|mhdr|keys|ilst|free|skip)$/.test(part.type)) blank(bytes, part)
    }
  }
  for (const box of top) if (box.type === 'moov') each(box); else if (!played.has(box.type)) blank(bytes, box)
}
