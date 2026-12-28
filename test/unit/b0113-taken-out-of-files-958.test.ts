import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { deflateSync } from 'node:zlib'
import { leaveOutPlace, leaveOutToSend } from '../../src/main/media/capture-metadata'
import { StoryAudioInputs } from '../../src/main/platform/story-audio-inputs'
import { VoiceCaptures } from '../../src/main/platform/voice-captures'

// #958 · #959 (the user, 12-25: «촬영 위치나, 기종같은 개인적인건 남거나 상대방에게 알려주면 안된다»; contracts/622-place-out-of-files.md 덧 3 · 덧 4): a picture,
// a film or a sound sent as a file says neither where nor when nor with what nor by whom it was made. Its look, its turn, its brightness and a song's own
// title stay (a picture's and a film's own words go since 덧 6), no byte moves, and a RAW picture keeps the camera its colours need. All files here are made up.
const text = (value: string) => Buffer.from(value, 'latin1')
const be32 = (...values: number[]) => { const out = Buffer.alloc(values.length * 4); values.forEach((value, index) => out.writeUInt32BE(value >>> 0, index * 4)); return out }
const be16 = (value: number) => { const out = Buffer.alloc(2); out.writeUInt16BE(value); return out }
const joined = (parts: (Buffer | string)[]) => Buffer.concat(parts.map(part => typeof part === 'string' ? text(part) : part))
const box = (type: string, ...parts: (Buffer | string)[]) => { const body = joined(parts); return Buffer.concat([be32(body.length + 8), text(type), body]) }
const segment = (marker: number, ...parts: (Buffer | string)[]) => { const body = joined(parts); return Buffer.concat([Buffer.from([0xff, marker]), be16(body.length + 2), body]) }
const gone = (bytes: Buffer, words: string[], where = '') => { for (const word of words) assert.ok(!bytes.includes(word, 0, 'latin1'), `${where} still says ${word}`) }
const stays = (bytes: Buffer, words: string[], where = '') => { for (const word of words) assert.ok(bytes.includes(word, 0, 'latin1'), `${where} lost ${word}`) }

// A TIFF written from its directories: a value of more than four bytes lies after them all; «@name» points to another directory.
type Value = string | number | Buffer | `@${string}`
type Rows = [tag: number, type: number, value: Value][]
function tiff(directories: Record<string, Rows>, { little = false, head = 8 } = {}): Buffer {
  const next: Record<string, string> = directories.small ? { first: 'small' } : {}
  const names = Object.keys(directories), at = new Map<string, number>(); let end = head
  for (const name of names) { at.set(name, end); end += 6 + directories[name]!.length * 12 }
  const tail: Buffer[] = [], out = Buffer.alloc(end), w16 = (value: number, to: number) => little ? out.writeUInt16LE(value, to) : out.writeUInt16BE(value, to), w32 = (value: number, to: number) => little ? out.writeUInt32LE(value, to) : out.writeUInt32BE(value, to)
  out.write(little ? 'II*\0' : 'MM\0*', 0, 'latin1'); w32(at.get(names[0]!)!, 4)
  let free = end
  for (const name of names) {
    const start = at.get(name)!; w16(directories[name]!.length, start)
    directories[name]!.forEach(([tag, type, value], index) => {
      const to = start + 2 + index * 12; w16(tag, to); w16(type, to + 2)
      if (typeof value === 'string' && value[0] === '@') { w32(1, to + 4); w32(at.get(value.slice(1))!, to + 8); return }
      if (typeof value === 'number') { w32(1, to + 4); if (type === 3) w16(value, to + 8); else w32(value, to + 8); return }
      const bytes = typeof value === 'string' ? text(`${value}\0`) : value, unit = type === 5 || type === 10 ? 8 : 1; w32(bytes.length / unit, to + 4)
      if (bytes.length <= 4) bytes.copy(out, to + 8); else { w32(free, to + 8); const padded = Buffer.concat([bytes, Buffer.alloc(bytes.length % 2)]); tail.push(padded); free += padded.length }
    })
    w32(next[name] ? at.get(next[name]!)! : 0, start + 2 + directories[name]!.length * 12)
  }
  return Buffer.concat([out, ...tail])
}
// What a reader finds there: each directory's tags with what they say.
function tags(bytes: Buffer, base = 0): Map<number, string> {
  const little = bytes[base] === 0x49, u16 = (at: number) => little ? bytes.readUInt16LE(at) : bytes.readUInt16BE(at), u32 = (at: number) => little ? bytes.readUInt32LE(at) : bytes.readUInt32BE(at), found = new Map<number, string>(), sizes = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8]
  const read = (offset: number): void => {
    if (!offset) return
    const at = base + offset, count = u16(at)
    for (let index = 0; index < count; index++) {
      const entry = at + 2 + index * 12, size = sizes[u16(entry + 2)]! * u32(entry + 4), from = size > 4 ? base + u32(entry + 8) : entry + 8
      found.set(u16(entry), bytes.toString('latin1', from, from + size)); if (u16(entry) === 0x8769 || u16(entry) === 0x014a) read(u32(entry + 8))
    }
    read(u32(at + 2 + count * 12))
  }
  read(u32(base + 4)); return found
}
const maker = (id: string) => { // An iPhone's: the two numbers of its brightness (0x21, 0x30) among its own.
  const out = Buffer.alloc(16 + 4 * 12 + 4); out.write('Apple iOS\0\0\x01MM', 0, 'latin1'); out.writeUInt16BE(4, 14); const from = out.length
  for (const [index, [tag, type, count, at]] of ([[0x01, 9, 1, 14], [0x21, 10, 1, from], [0x2b, 2, id.length + 1, from + 16], [0x30, 10, 1, from + 8]] as const).entries()) { out.writeUInt16BE(tag, 16 + index * 12); out.writeUInt16BE(type, 18 + index * 12); out.writeUInt32BE(count, 20 + index * 12); out.writeUInt32BE(at, 24 + index * 12) }
  return Buffer.concat([out, be32(1011, 1000, 65, 10000), text(`${id}\0`)])
}
const said = ['2024:03:05', '11:22:33', '2023:01:02', '+09:00', '777', 'TESTMAKE', 'TESTMODEL', '17.1.TEST', 'TESTHOST', 'TEST PERSON', '(C) PERSON', 'OWNER-X', 'BODY-123', 'LENSMAKE-X', 'LENSMODEL-X', 'LENS-456', 'UNIQUE-789', 'MAKER-SECRET', 'THUMBMAKE', 'A WALK']
const taken = (note: Buffer | string = 'MAKER-SECRET') => ({
  first: [[0x010e, 2, 'A WALK'], [0x010f, 2, 'TESTMAKE'], [0x0110, 2, 'TESTMODEL'], [0x0112, 3, 6], [0x011a, 5, be32(72, 1)], [0x0131, 2, '17.1.TEST'], [0x0132, 2, '2024:03:05 11:22:33'], [0x013b, 2, 'TEST PERSON'], [0x013c, 2, 'TESTHOST'], [0x8298, 2, '(C) PERSON'], [0x8769, 4, '@exif'], [0x9c9d, 1, 'TEST PERSON']],
  exif: [[0x829a, 5, be32(1, 100)], [0x9003, 2, '2024:03:05 11:22:33'], [0x9004, 2, '2023:01:02 11:22:33'], [0x9010, 2, '+09:00'], [0x9011, 2, '+09:00'], [0x9012, 2, '+09:00'], [0x927c, 7, typeof note === 'string' ? text(note) : note], [0x9290, 2, '777'], [0x9291, 2, '777'], [0x9292, 2, '777'],
    [0xa001, 3, 1], [0xa002, 4, 4032], [0xa420, 2, 'UNIQUE-789'], [0xa430, 2, 'OWNER-X'], [0xa431, 2, 'BODY-123'], [0xa432, 5, be32(24, 1, 70, 1, 28, 10, 28, 10)], [0xa433, 2, 'LENSMAKE-X'], [0xa434, 2, 'LENSMODEL-X'], [0xa435, 2, 'LENS-456']],
  small: [[0x010f, 2, 'THUMBMAKE'], [0x0110, 2, 'TESTMODEL'], [0x0132, 2, '2024:03:05 11:22:33'], [0x0103, 3, 6], [0x0201, 4, 77]]
} as Record<string, Rows>)
const look = [0x0112, 0x011a, 0x829a, 0xa001, 0xa002, 0x0103, 0x0201]
const picture = Buffer.concat([segment(0xda, Buffer.alloc(10, 1)), Buffer.from([0x12, 0xff, 0x00, 0x34, 0xff, 0xd9])])
const crc = (bytes: Buffer) => { let value = 0xffffffff; for (const byte of bytes) { value ^= byte; for (let bit = 0; bit < 8; bit++) value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1 } return (value ^ 0xffffffff) >>> 0 }
const chunk = (type: string, data: Buffer | string) => { const body = joined([type, data]); return Buffer.concat([be32(body.length - 4), body, be32(crc(body))]) }
const iptc = (...sets: [number, string][]) => { const data = Buffer.concat(sets.map(([set, value]) => Buffer.concat([Buffer.from([0x1c, 2, set]), be16(value.length), text(value)]))); return Buffer.concat([text('Photoshop 3.0\0'), text('8BIM'), be16(0x0404), be16(0), be32(data.length), data, Buffer.alloc(data.length % 2)]) }
const xmpSaid = ['2024-03-05', 'XMPTOOL', 'XMPMAKE', 'XMPSERIAL', 'XMPPERSON', 'XMPLENS', 'uuid:DOC', 'uuid:ORIG', 'HISTORY-X', 'DRONE-9', 'XMPSUBSEC', 'person@example.test', 'xmp:Rating', 'A CITY WALK']
const xmp = `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF><rdf:Description xmlns:xmpMM="http://ns.adobe.com/xap/1.0/mm/" xmp:CreateDate="2024-03-05T11:22:33" xmp:ModifyDate='2024-03-05T11:22:33' xmp:CreatorTool="XMPTOOL 1.0" tiff:Make="XMPMAKE" exif:DateTimeOriginal="2024-03-05T11:22:33" aux:SerialNumber="XMPSERIAL" aux:Lens="XMPLENS" drone-dji:DroneSerialNumber="DRONE-9" photoshop:DateCreated="2024-03-05" xmpMM:DocumentID="uuid:DOC" exif:SubsecTimeOriginal="XMPSUBSEC" tiff:Orientation="6" hdrgm:Version="1.0" hdrgm:GainMapMax="2.3" xmp:Rating="4">`
  + `<dc:creator><rdf:Seq><rdf:li>XMPPERSON</rdf:li></rdf:Seq></dc:creator><dc:rights><rdf:Alt><rdf:li xml:lang="x-default">XMPPERSON</rdf:li></rdf:Alt></dc:rights><xmpMM:DerivedFrom stRef:documentID="uuid:ORIG" stRef:path="a/b"/><xmpMM:History><rdf:Seq><rdf:li stEvt:when="2024-03-05" stEvt:softwareAgent="HISTORY-X"/></rdf:Seq></xmpMM:History><Iptc4xmpCore:CreatorContactInfo Iptc4xmpCore:CiEmailWork="person@example.test"/><dc:title>A CITY WALK</dc:title></rdf:Description></rdf:RDF></x:xmpmeta>`
const xmpLook = ['tiff:Orientation="6"', 'hdrgm:Version="1.0"', 'hdrgm:GainMapMax="2.3"', 'xmlns:xmpMM="http://ns.adobe.com/xap/1.0/mm/"']

test('T-1 a JPEG: no moment, device or person in its EXIF, the small picture\'s, its XMP or its IPTC; how it looks and is turned stays', () => {
  for (const little of [false, true]) {
    const exif = tiff(taken(), { little }), bytes = Buffer.concat([Buffer.from([0xff, 0xd8]), segment(0xe1, 'Exif\0\0', exif), segment(0xe1, 'http://ns.adobe.com/xap/1.0/\0', xmp),
      segment(0xed, iptc([55, '20240305'], [60, '112233+0900'], [62, '20240305'], [63, '112233+0900'], [65, 'IPTCTOOL'], [70, '1.0X'], [80, 'IPTCPERSON'], [85, 'IPTCJOB'], [110, 'IPTCCREDIT'], [116, 'IPTCRIGHT'], [120, 'A CITY WALK'])), segment(0xe2, 'ICC_PROFILE\0COLOUR'), segment(0xe5, 'ssuniqueid\0SAMSUNG-ID'), picture]), before = Buffer.from(bytes)
    for (const word of [...said, ...xmpSaid]) assert.ok(before.includes(word), word)
    leaveOutPlace(bytes); gone(bytes, [...said, ...xmpSaid, '20240305', '112233', 'IPTCTOOL', '1.0X', 'IPTCPERSON', 'IPTCJOB', 'IPTCCREDIT', 'IPTCRIGHT', 'SAMSUNG-ID']); stays(bytes, [...xmpLook, 'ICC_PROFILE'])
    assert.equal(bytes.length, before.length); assert.ok(bytes.subarray(-picture.length).equals(picture))
    // Nothing of its IPTC stays, not even spaces: a reader makes a day of nothing out of them («0000:00:00», iOS measured it).
    const block = bytes.indexOf('8BIM') + 12, long = bytes.readUInt32BE(block - 4); assert.ok(long > 100 && bytes.subarray(block, block + long).every(byte => byte === 0))
    const at = bytes.indexOf('Exif\0\0') + 6, now = tags(bytes, at), old = tags(before, at)
    assert.deepEqual([...now.keys()].sort((a, b) => a - b), [...look, 0x8769].sort((a, b) => a - b), 'the entries themselves are gone'); for (const tag of look) assert.equal(now.get(tag), old.get(tag), tag.toString(16))
  }
})

test('T-2 an iPhone\'s own note keeps the two numbers an HDR picture\'s brightness is read from, and nothing else', () => {
  const bytes = Buffer.concat([Buffer.from([0xff, 0xd8]), segment(0xe1, 'Exif\0\0', tiff(taken(maker('PHOTO-ID-43')))), picture]); leaveOutPlace(bytes); gone(bytes, ['PHOTO-ID-43', '2024:03:05'])
  const note = text(tags(bytes, bytes.indexOf('Exif\0\0') + 6).get(0x927c)!), rows = Array.from({ length: note.readUInt16BE(14) }, (_, index) => 16 + index * 12)
  assert.equal(note.toString('latin1', 0, 14), 'Apple iOS\0\0\x01MM')
  assert.deepEqual(rows.map(at => [note.readUInt16BE(at), note.readUInt16BE(at + 2), note.readUInt32BE(at + 4), note.readInt32BE(note.readUInt32BE(at + 8)), note.readInt32BE(note.readUInt32BE(at + 8) + 4)]), [[0x21, 10, 1, 1011, 1000], [0x30, 10, 1, 65, 10000]])
})

test('T-3 a HEIC, a PNG and a WebP: the same; a PNG\'s own time and words too, every piece still adding up', () => {
  const heic = Buffer.concat([box('ftyp', 'heic', be32(0), 'mif1heic'), box('meta', be32(0), box('hdlr', be32(0, 0), 'pict', Buffer.alloc(13))), box('mdat', 'IMAGE', be32(6), 'Exif\0\0', tiff(taken(maker('PHOTO-ID-43'))), xmp, 'IMAGE-END')]), size = heic.length
  leaveOutPlace(heic); gone(heic, [...said, ...xmpSaid, 'PHOTO-ID-43'], 'heic'); stays(heic, [...xmpLook, 'IMAGE-END', 'Apple iOS', 'pict']); assert.equal(heic.length, size)
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', Buffer.alloc(13, 1)), chunk('tIME', Buffer.from([7, 232, 3, 5, 11, 22, 33])), chunk('eXIf', tiff(taken())), chunk('iTXt', `XML:com.adobe.xmp\0\0\0\0\0${xmp}`), chunk('tEXt', 'Creation Time\x002024:03:05'), chunk('tEXt', 'Software\0PNGTOOL'), chunk('tEXt', 'Source\0PNGCAMERA'),
    chunk('zTXt', Buffer.concat([text('Author\0\0'), deflateSync(text('TEST PERSON'))])), chunk('iTXt', 'Copyright\0\0\0\0\0PNGPERSON'), chunk('tEXt', 'date:create\x002024-03-05T11:22:33'), chunk('tEXt', 'Title\0A CITY WALK'), chunk('IDAT', 'IMAGE'), chunk('IEND', '')]), long = png.length
  leaveOutPlace(png); gone(png, [...said, ...xmpSaid, 'Title', 'PNGTOOL', 'PNGCAMERA', 'PNGPERSON', 'tIME', 'Author'], 'png'); stays(png, ['IMAGE', ...xmpLook]); assert.equal(png.length, long)
  for (let at = 8; at < png.length;) { const length = png.readUInt32BE(at); assert.equal(png.readUInt32BE(at + 8 + length), crc(png.subarray(at + 4, at + 8 + length))); at += 12 + length }
  const riff = (type: string, data: Buffer) => { const length = Buffer.alloc(4); length.writeUInt32LE(data.length); return Buffer.concat([text(type), length, data, Buffer.alloc(data.length % 2)]) }
  const webp = riff('RIFF', Buffer.concat([text('WEBP'), riff('VP8 ', text('IMAGE')), riff('EXIF', tiff(taken(), { little: true })), riff('XMP ', text(xmp))])); leaveOutPlace(webp); gone(webp, [...said, ...xmpSaid], 'webp'); stays(webp, [...xmpLook, 'IMAGE'])
})

test('T-4 a RAW picture keeps the camera and its note, which its colours need; a drawn TIFF does not', () => {
  const kept = ['TESTMAKE', 'TESTMODEL', 'MAKER-SECRET', 'UNIQUECAMERA'], left = said.filter(word => !kept.includes(word) && word !== 'THUMBMAKE')
  const rows = (more: Rows = []) => { const all = taken(); all.first = [...all.first!, ...more]; delete all.small; return all }
  const raws: Record<string, Buffer> = { DNG: tiff(rows([[0xc612, 1, Buffer.from([1, 4, 0, 0])], [0xc614, 2, 'UNIQUECAMERA'], [0xc62f, 2, 'BODY-123'], [0xc71b, 2, '2024:03:05']])), NEF: tiff({ ...rows([[0x014a, 4, '@sub']]), sub: [[0x0106, 3, 32803], [0x0132, 2, '2024:03:05']] }, { little: true }), ARW: tiff({ ...rows([[0x0103, 3, 32767]]) }, { little: true }) }
  const cr2 = tiff(rows(), { little: true, head: 16 }); cr2.write('CR\x02\0', 8, 'latin1'); raws.CR2 = cr2
  const rw2 = tiff(rows(), { little: true }); rw2[2] = 0x55; raws.RW2 = Buffer.concat([rw2, Buffer.from([0xff, 0xd8]), segment(0xe1, 'Exif\0\0', tiff(rows())), picture])
  raws.RAF = Buffer.concat([text('FUJIFILMCCD-RAW 0201'), Buffer.alloc(80), Buffer.from([0xff, 0xd8]), segment(0xe1, 'Exif\0\0', tiff(rows())), picture, text('RAW-DATA')])
  for (const [name, bytes] of Object.entries(raws)) { const size = bytes.length; leaveOutPlace(bytes); gone(bytes, left, name); stays(bytes, name === 'DNG' ? kept : kept.slice(0, 3), name); assert.equal(bytes.length, size) }
  // Canon's newer one is boxed: its directories one by one, the place alone in the fourth, and the camera's timed notes, whose colours stay.
  const record = (type: number, words: string) => { const out = Buffer.alloc(12); out.writeUInt32LE(12 + words.length); out.writeUInt16LE(type, 4); return Buffer.concat([out, text(words)]) }, notes = Buffer.concat([record(1, 'CTMD-TIME'), record(8, 'CTMD-COLOUR')])
  const own = (rows: Rows) => tiff({ one: rows }, { little: true }), all = taken(), ftyp = box('ftyp', 'crx ', be32(1), 'crx isom'), track = box('trak', box('tkhd', be32(0, 0x11223344), Buffer.alloc(72)), box('mdia', box('mdhd', be32(0, 0x11223344), Buffer.alloc(12)), box('hdlr', be32(0, 0), 'meta', Buffer.alloc(13)), box('minf', box('stbl', box('stsd', be32(0, 1), box('CTMD', Buffer.alloc(16))), box('stsz', be32(0, notes.length, 1)), box('stsc', be32(0, 1, 1, 1, 1)), box('stco', be32(0, 1, ftyp.length + 8))))))
  const cr3 = Buffer.concat([ftyp, box('mdat', notes), box('moov', box('uuid', Buffer.from('85c0b687820f11e08111f4ce462b6a48', 'hex'), box('CNCV', 'CanonCR3'), box('CMT1', own(all.first!.filter(row => row[0] !== 0x8769))), box('CMT2', own(all.exif!)), box('CMT4', own([[1, 2, 'N'], [2, 5, be32(37, 1, 34, 1, 5678, 100)], [0x1d, 2, '2024:03:05']]))), box('mvhd', be32(0, 0x11223344), Buffer.alloc(80)), track)]), size = cr3.length
  leaveOutPlace(cr3); gone(cr3, [...left, 'CTMD-TIME'], 'CR3'); stays(cr3, ['TESTMAKE', 'TESTMODEL', 'MAKER-SECRET', 'CTMD-COLOUR', 'CanonCR3'], 'CR3'); assert.ok(!cr3.includes(be32(0x11223344))); assert.ok(!cr3.includes(Buffer.from([0x2e, 0x16, 0, 0, 100, 0, 0, 0])), 'its place'); assert.equal(cr3.length, size)
  const drawn = tiff({ ...rows(), exif: taken().exif!, }); leaveOutPlace(drawn); gone(drawn, said.filter(word => word !== 'THUMBMAKE'), 'TIFF'); assert.deepEqual([...tags(drawn).keys()].sort((a, b) => a - b), [0x0112, 0x011a, 0x829a, 0x8769, 0xa001, 0xa002])
})

const day = be32(0, 0x11223344), quick = (value: string) => joined([be16(value.length), be16(0x15c7), value]), data = (value: string) => box('data', be32(1, 0), value)
const track = (handler: string, at: number, size: number, entry: Buffer) => box('trak', box('tkhd', day, Buffer.alloc(72, 9)), box('mdia', box('mdhd', day, Buffer.alloc(12, 9)), box('hdlr', be32(0, 0), handler, Buffer.alloc(13)), box('minf', box('stbl', box('stsd', be32(0, 1), entry), box('stsz', be32(0, size, 1)), box('stsc', be32(0, 1, 1, 1, 1)), box('stco', be32(0, 1, at))))))
const mp4a = (...more: Buffer[]) => box('mp4a', Buffer.alloc(28), box('esds', 'CONFIG'), ...more)
const freeform = (name: string, value: string) => box('----', box('mean', be32(0), 'com.apple.iTunes'), box('name', be32(0), name), data(value))
const tunes = (...items: Buffer[]) => box('meta', be32(0), box('hdlr', be32(0, 0), 'mdir', Buffer.alloc(13)), box('ilst', ...items))
function movie(brand: string, tracks: (at: number) => Buffer[], ...notes: Buffer[]): Buffer { const ftyp = box('ftyp', brand, be32(0), brand), media = box('mdat', 'PICTURE-AND-SOUND'); return Buffer.concat([ftyp, media, box('moov', box('mvhd', day, Buffer.alloc(80, 9)), ...tracks(ftyp.length + 8), ...notes)]) }

test('T-5 a film sent as a file: no time in its heads, no maker, model, program or person in its notes, nor its title; its picture stays', () => {
  const names = ['com.apple.quicktime.creationdate', 'com.apple.quicktime.make', 'com.apple.quicktime.model', 'com.apple.quicktime.software', 'com.apple.quicktime.author', 'com.apple.quicktime.content.identifier', 'com.android.version', 'com.apple.quicktime.title', 'com.apple.quicktime.full-frame-rate-playback-intent']
  const values = ['2024-03-05T11:22:33+0900', 'FILMMAKE', 'FILMMODEL', 'FILMSOFT', 'FILMPERSON', 'FILM-CONTENT-ID', 'ANDROID-14', 'A CITY WALK', 'RATE-1']
  const keyed = box('meta', box('hdlr', be32(0, 0), 'mdta', Buffer.alloc(13)), box('keys', be32(0, names.length), ...names.map(name => box('mdta', name))), box('ilst', ...values.map((value, index) => Buffer.concat([be32(value.length + 24, index + 1), data(value)]))))
  const bytes = movie('qt  ', at => [track('vide', at, 7, box('avc1', 'X')), track('soun', at + 8, 9, mp4a())], box('udta', ...([['\u00a9day', '2024'], ['\u00a9mak', 'FILMMAKE'], ['\u00a9mod', 'FILMMODEL'], ['\u00a9swr', 'FILMSOFT'], ['\u00a9too', 'FILMTOOL'], ['\u00a9nam', 'A CITY WALK']] as const).map(([type, value]) => box(type, quick(value))),
    box('smta', box('mdln', 'SM-TEST')), box('auth', be32(0), 'FILMPERSON'), box('CAME', 'CAMERA-SERIAL'), box('chpl', 'CHAPTERS')), keyed), before = Buffer.from(bytes)
  const nrtm = Buffer.concat([bytes, box('meta', be32(0), box('hdlr', be32(0, 0), 'nrtm', Buffer.alloc(13)), box('xml ', be32(0), '<NonRealTimeMeta><CreationDate value="2024-03-05"/><Device modelName="FILMMODEL" serialNo="5"/></NonRealTimeMeta>'))])
  for (const each of [bytes, nrtm]) { const size = each.length; leaveOutPlace(each); gone(each, ['2024', 'FILMMAKE', 'FILMMODEL', 'FILMSOFT', 'FILMTOOL', 'FILMPERSON', 'FILM-CONTENT-ID', 'ANDROID-14', 'SM-TEST', 'CAMERA-SERIAL', 'A CITY WALK']); stays(each, ['RATE-1', 'CHAPTERS', 'PICTURE-AND-SOUND', 'CONFIG']); assert.ok(!each.includes(be32(0x11223344)), 'its times'); assert.equal(each.length, size) }
  assert.equal(bytes.indexOf('PICTURE-AND-SOUND'), before.indexOf('PICTURE-AND-SOUND'))
  // The film after a Samsung or a Google picture, and what a Samsung writes last.
  const live = Buffer.concat([Buffer.from([0xff, 0xd8]), segment(0xe1, 'Exif\0\0', tiff(taken())), picture, before, text('Image_UTC_Data1709605353123MCC_Data450SEFH')]); leaveOutPlace(live); gone(live, ['FILMMODEL', '1709605353123', 'MCC_Data450', 'TESTMODEL']); stays(live, ['Image_UTC_Data0000000000000', 'MCC_Data000SEFH', 'PICTURE-AND-SOUND'])
})

test('T-6 a song sent as a file: who bought it, when and with what it was made go; the song\'s own words, its cover and its gapless numbers stay; a memo\'s title goes', () => {
  const buyer = box('pinf', box('frma', 'mp4a'), box('schi', box('user', 'BUYER-ID'), box('name', 'BUYER NAME')))
  const song = movie('M4A ', at => [track('soun', at, 17, mp4a(buyer))], box('udta', tunes(box('\u00a9nam', data('THE SONG')), box('\u00a9ART', data('THE ARTIST')), box('\u00a9alb', data('THE ALBUM')), box('trkn', data('\0\0\0\x01')), box('\u00a9lyr', data('THE WORDS')), box('covr', data('THE COVER')), box('\u00a9day', data('2019')), box('cprt', data('THE LABEL')),
    box('apID', data('buyer@example.test')), box('ownr', data('BUYER NAME')), box('purd', data('2024-03-05 11:22:33')), box('cnID', data('SONGID-1')), box('\u00a9too', data('SONGTOOL')), freeform('iTunSMPB', 'GAPLESS'), freeform('Encoding Params', 'SONGPARAMS')))), size = song.length
  leaveOutPlace(song); gone(song, ['BUYER', 'buyer@', '2024', 'SONGID-1', 'SONGTOOL', 'SONGPARAMS', 'THE LABEL'], 'song'); stays(song, ['THE SONG', 'THE ARTIST', 'THE ALBUM', 'trkn', 'THE WORDS', 'THE COVER', '2019', 'GAPLESS', 'CONFIG', 'PICTURE-AND-SOUND']); assert.ok(!song.includes(be32(0x11223344))); assert.equal(song.length, size)
  const memo = movie('M4A ', at => [track('soun', at, 17, mp4a())], box('udta', tunes(box('\u00a9nam', data('GANGNAM-DAERO 12')), box('\u00a9too', data('com.apple.VoiceMemos (iPhone Version 17.1)')), box('\u00a9day', data('2024-03-05T11:22:33Z')), freeform('voice-memo-uuid', 'MEMO-UUID'))))
  leaveOutPlace(memo); gone(memo, ['GANGNAM', 'VoiceMemos', '2024', 'MEMO-UUID', 'iPhone'], 'memo'); stays(memo, ['PICTURE-AND-SOUND'])
})

test('T-7 an MP3\'s tag and a WAV\'s: the same; the sound where it was', () => {
  const safe = (value: number) => Buffer.from([value >> 21 & 127, value >> 14 & 127, value >> 7 & 127, value & 127])
  for (const version of [2, 3, 4]) for (const footer of version === 4 ? [false, true] : [false]) {
    const frame = (name: string, value: string) => version === 2 ? joined([name, be32(value.length).subarray(1), value]) : joined([name, version === 4 ? safe(value.length) : be32(value.length), be16(0), value]), n = (old: string, now: string) => version === 2 ? old : now, w = '\0'
    const frames = [frame(n('TT2', 'TIT2'), `${w}THE SONG`), frame(n('TEN', 'TENC'), `${w}MP3PERSON`), frame(n('TSS', 'TSSE'), `${w}MP3TOOL`), frame(n('UFI', 'UFID'), 'owner\0MP3-ID'), frame(n('TP1', 'TPE1'), `${w}THE ARTIST`), ...version === 2 ? [] : [frame('PRIV', 'MP3PRIVATE'), frame('TOWN', `${w}MP3BUYER`)], ...version === 4 ? [frame('TDEN', `${w}2024-03-05T11:22`), frame('TDTG', `${w}2024-03-05`), frame('TDRC', `${w}2024-03-05`)] : [],
      frame(n('TYE', version === 4 ? 'TDRL' : 'TYER'), `${w}2019`), frame(n('PIC', 'APIC'), `${w}THE COVER${'\x01'.repeat(200)}`)]
    const body = Buffer.concat([...frames, Buffer.alloc(footer ? 0 : 30)]), bytes = Buffer.concat([text('ID3'), Buffer.from([version, 0, footer ? 0x10 : 0]), safe(body.length), body, ...footer ? [text('3DI'), Buffer.alloc(7)] : [], text('\xff\xfbSOUND')]), before = Buffer.from(bytes)
    leaveOutPlace(bytes); gone(bytes, ['MP3PERSON', 'MP3TOOL', 'MP3-ID', 'MP3PRIVATE', 'MP3BUYER', '2024'], `v2.${version}`); stays(bytes, ['THE SONG', 'THE ARTIST', `THE COVER${'\x01'.repeat(200)}`, '2019'], `v2.${version}`)
    assert.equal(bytes.length, before.length); assert.equal(bytes.indexOf('\xff\xfbSOUND', 0, 'latin1'), before.indexOf('\xff\xfbSOUND', 0, 'latin1')); assert.ok(bytes.subarray(0, 5).equals(before.subarray(0, 5)))
  }
  const riff = (type: string, value: Buffer | string) => { const body = joined([value]), length = Buffer.alloc(4); length.writeUInt32LE(body.length); return Buffer.concat([text(type), length, body, Buffer.alloc(body.length % 2)]) }
  const wav = riff('RIFF', joined(['WAVE', riff('fmt ', Buffer.alloc(16, 1)), riff('bext', 'WAVRECORDER 2024-03-05 11:22:33'), riff('LIST', joined(['INFO', riff('INAM', 'THE SONG'), riff('ISFT', 'WAVTOOL'), riff('ICRD', '2024-03-05')])), riff('data', 'SOUND')])), before = Buffer.from(wav)
  leaveOutPlace(wav); gone(wav, ['WAVRECORDER', '2024', 'WAVTOOL']); stays(wav, ['THE SONG', 'fmt ']); assert.equal(wav.indexOf('SOUND'), before.indexOf('SOUND')); assert.equal(wav.length, before.length)
})

test('T-8 what this window records says no time: a voice message as it is kept, a video message as it goes', () => {
  const captures = new VoiceCaptures(() => {}), target = { id: '11111111-1111-4111-8111-111111111111', chatId: 'chat1' }, recorded = movie('mp42', at => [track('soun', at, 17, mp4a())])
  captures.reserve({ validate() {} }, target, captures.generationToken()); captures.permissionReady(target); captures.activate(target)
  const preview = captures.finish(target, new Uint8Array(recorded)), sent = Buffer.from(captures.forSend(target, preview.sha256)); captures.clear()
  assert.ok(recorded.includes(be32(0x11223344)) && !sent.includes(be32(0x11223344))); stays(sent, ['PICTURE-AND-SOUND', 'CONFIG']); assert.equal(sent.length, recorded.length)
  const main = readFileSync('src/main/index.ts', 'utf8')
  assert.match(main, /inquiries\(uid\)\.sendRoundVideo\(message, recordedToSend\(bytes\), facts, roundVideoSide\)/); assert.match(main, /account\.sendRoundVideo\(request,recordedToSend\(bytes\)\)/)
})

test('T-9 a photo that could not be drawn anew, and a GIF, go through the same; a broken file and a document go as they are; no long name takes long', () => {
  const photo = Buffer.concat([Buffer.from([0xff, 0xd8]), segment(0xe1, 'Exif\0\0', tiff(taken())), picture]); leaveOutToSend(photo, 'image'); gone(photo, said)
  const gif = joined(['GIF89a', Buffer.alloc(7), '!\xff\x0bXMP DataXMP', xmp, ';']); leaveOutToSend(gif, 'image'); gone(gif, xmpSaid); stays(gif, xmpLook)
  for (const start of ['%PDF-1.7 ', 'PK\x03\x04', '2024:03:05 TESTMAKE ']) { const bytes = joined([start, tiff(taken()), xmp, 'ID3']), before = Buffer.from(bytes); leaveOutPlace(bytes); assert.ok(bytes.equals(before), start) }
  const whole = [photo, movie('M4A ', at => [track('soun', at, 17, mp4a())], box('udta', tunes(box('\u00a9too', data('X'))))), tiff(taken(maker('ID'))), joined(['ID3', Buffer.from([4, 0, 0, 0, 0, 0, 40]), 'TENC', be32(9), be16(0), 'PERSON', Buffer.alloc(30)])]
  for (const bytes of whole) for (let end = 0; end < bytes.length; end += 7) { const part = Buffer.from(bytes.subarray(0, end)); leaveOutPlace(part); assert.equal(part.length, end) }
  // A picture's depth is a long run of letters in its XMP: looked at once, not from each letter on.
  const depth = Buffer.concat([Buffer.from([0xff, 0xd8]), segment(0xe1, 'http://ns.adobe.com/xap/1.0/\0', `<x:xmpmeta GDepth:Data="${'A'.repeat(60000)}" tiff:Make="XMPMAKE"></x:xmpmeta>`), picture]), at = performance.now(); leaveOutPlace(depth); gone(depth, ['XMPMAKE']); assert.ok(performance.now() - at < 1000, `${Math.round(performance.now() - at)} ms`)
})

test('T-10 a story\'s sound file: cleaned as it is picked, so what is heard, kept and sent is one and the same; the person\'s own file stays', async () => {
  const le = (value: number, size = 4) => { const out = Buffer.alloc(size); out.writeUIntLE(value, 0, size); return out }, piece = (type: string, data: Buffer) => joined([type, le(data.length), data, Buffer.alloc(data.length % 2)])
  const sound = Buffer.alloc(16000, 7), format = joined([le(1, 2), le(1, 2), le(8000), le(16000), le(2, 2), le(16, 2)])
  const body = joined(['WAVE', piece('fmt ', format), piece('bext', text('WAVRECORDER 2024-03-05 11:22:33 ')), piece('LIST', joined(['INFO', piece('IENG', text('WAVPERSON')), piece('INAM', text('THE SONG'))])), piece('data', sound), piece('id3 ', text('ID3\x03\0\0\0\0\0\x13PRIV\0\0\0\x09\0\0WAVBUYER1'))])
  const wav = piece('RIFF', body), folder = mkdtempSync(join(tmpdir(), 'morse-958-')), path = join(folder, 'a.wav'), inputs = new StoryAudioInputs(), owner = { key: 'draft', validate: () => {} }
  try {
    writeFileSync(path, wav)
    const picked = (await inputs.pick(owner as never, async () => path))!
    inputs.confirm(owner as never, { id: randomUUID(), draftRevision: randomUUID(), sourceId: picked.id, duration: picked.declaredDuration })
    const sent = Buffer.from(inputs.forSave(owner as never, picked.id))
    gone(sent, ['WAVRECORDER', '2024', 'WAVPERSON', 'WAVBUYER1', 'THE SONG']); assert.ok(sent.includes(sound)) // nothing but its sound (덧 5)
    assert.equal(sent.length, wav.length); assert.equal(picked.sha256, createHash('sha256').update(sent).digest('hex'))
    assert.ok(readFileSync(path).equals(wav), 'the file on the disk is not touched')
  } finally { inputs.clear(); rmSync(folder, { recursive: true, force: true }) }
})

test('T-11 the signed story of how it was made (C2PA) goes whole, from every kind that can carry one; what else stands in the same place stays', () => {
  const le = (value: number) => { const out = Buffer.alloc(4); out.writeUInt32LE(value); return out }, piece = (type: string, data: Buffer | string) => { const body = joined([data]); return joined([type, le(body.length), body, Buffer.alloc(body.length % 2)]) }
  const claim = 'c2pa.claim CLAIMDEVICE 2024-03-05T11:22:33', jumbf = box('jumb', box('jumd', Buffer.from('6332706100110010800000aa00389b71', 'hex'), '\x03c2pa\0'), box('cbor', claim)), said = ['CLAIMDEVICE', '2024-03-05'], xmpOf = '<x:xmpmeta><rdf:Description dcterms:provenance="self#jumbf=/c2pa/urn:uuid:CLAIMDEVICE" tiff:Orientation="6"/></x:xmpmeta>'
  // Two pieces of one box in a JPEG: the second repeats the box's head and carries no name of its own. Another box of the same mark (a JPEG XT layer) stays.
  const jp = (number: number, order: number, data: Buffer) => segment(0xeb, joined(['JP', be16(number), be32(order), data])), cut = jumbf.length - 24
  const photo = joined([Buffer.from([0xff, 0xd8]), segment(0xe1, `http://ns.adobe.com/xap/1.0/\0${xmpOf}`), jp(1, 1, jumbf.subarray(0, cut)), jp(1, 2, joined([jumbf.subarray(0, 8), jumbf.subarray(cut)])), jp(2, 1, box('RESI', 'LAYER')), segment(0xe2, 'ICC_PROFILE\0COLOUR'), picture])
  const uuid = box('uuid', Buffer.from('d8fec3d61b0e483c92975828877ec481', 'hex'), be32(0), 'manifest\0', be32(0, 0), jumbf), other = box('uuid', Buffer.alloc(16, 5), 'ANOTHER-BOX')
  const heic = joined([box('ftyp', 'heic', be32(0), 'mif1heic'), uuid, other, box('meta', be32(0), box('hdlr', be32(0, 0), 'pict', Buffer.alloc(12))), box('mdat', 'PIXELS')])
  const film = joined([box('ftyp', 'mp42', be32(0), 'isom'), uuid, other, box('moov', box('mvhd', be32(0, 1), Buffer.alloc(92))), box('mdat', 'PIXELS')])
  const png = joined([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', Buffer.alloc(13, 1)), chunk('caBX', jumbf), chunk('IDAT', 'PIXELS'), chunk('IEND', '')])
  const webp = piece('RIFF', joined(['WEBP', piece('VP8 ', 'PIXELS'), piece('C2PA', jumbf)])), wav = piece('RIFF', joined(['WAVE', piece('data', 'PIXELS'), piece('C2PA', jumbf)])), drawing = tiff({ first: [[0x0106, 3, 2], [0x0112, 3, 6], [0xcd41, 7, jumbf]] })
  const gif = joined(['GIF89a', Buffer.alloc(7), '!\xff\x0bC2PA_GIF\x01\0\0', Buffer.from([jumbf.length]), jumbf, '\0', 'PIXELS;']), song = joined(['ID3\x03\0\0', Buffer.from([0, 0, (jumbf.length + 42) >> 7, (jumbf.length + 42) & 127]), 'GEOB', be32(jumbf.length + 32), '\0\0', '\0application/x-c2pa-manifest-store\0'.slice(0, 32), jumbf, 'PIXELS'])
  for (const [name, bytes, kept] of [['jpeg', photo, ['LAYER', 'ICC_PROFILE', 'tiff:Orientation="6"']], ['heic', heic, ['PIXELS', 'ANOTHER-BOX', 'pict']], ['film', film, ['PIXELS', 'ANOTHER-BOX', 'mvhd']], ['png', png, ['PIXELS']], ['webp', webp, ['PIXELS']], ['wav', wav, ['PIXELS']], ['tiff', drawing, []], ['gif', gif, ['PIXELS']], ['mp3', song, ['PIXELS']]] as [string, Buffer, string[]][]) {
    const before = Buffer.from(bytes); assert.ok(before.includes('CLAIMDEVICE'), name); leaveOutPlace(bytes)
    gone(bytes, [...said, 'c2pa.claim'], name); stays(bytes, kept, name); assert.equal(bytes.length, before.length, name)
  }
})
// iOS on the board, 12-25 18:00:12. Measured 18:1x on a GIF made by macOS's own writer: 0.241.63 broke 33 of the 255 places a piece can end at (no
// picture left, or one fewer) and 105 still said where. Every block's length is read here as a reader does: one written over is seen at once.
test('T-12 a GIF keeps every picture and every piece\'s length, wherever its notes are cut, and says neither where nor when', () => {
  const picture = Buffer.from([0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x4c, 1, 0]), loop = '!\xff\x0bNETSCAPE2.0\x03\x01\0\0\0'
  const cut = (words: Buffer) => { const out: Buffer[] = []; for (let at = 0; at < words.length; at += 255) { const piece = words.subarray(at, at + 255); out.push(Buffer.from([piece.length]), piece) } return joined([...out, '\0']) }
  const gifOf = (...notes: (Buffer | string)[]) => joined(['GIF89a', Buffer.from([1, 0, 1, 0, 0x80, 0, 0, 0, 0, 0, 255, 255, 255]), loop, ...notes, picture, picture, picture, ';'])
  const read = (bytes: Buffer, where: string): { pictures: number; notes: Map<string, string> } => {
    const notes = new Map<string, string>(), pieces = (from: number): { words: Buffer; end: number } => { const all: Buffer[] = []; let at = from; for (; bytes[at]; at += 1 + bytes[at]!) { assert.ok(at + 1 + bytes[at]! < bytes.length, `${where}: a piece runs past the end`); all.push(bytes.subarray(at + 1, at + 1 + bytes[at]!)) } return { words: Buffer.concat(all), end: at + 1 } }
    let at = 19, pictures = 0
    while (bytes[at] !== 0x3b) {
      if (bytes[at] === 0x2c) { pictures++; at = pieces(at + 11).end } else { assert.equal(bytes[at], 0x21, `${where}: no block at ${at}`); const { words, end } = pieces(at + 14); notes.set(bytes.toString('latin1', at + 3, at + 14), words.toString('latin1')); at = end }
    }
    assert.equal(at, bytes.length - 1, where); return { pictures, notes }
  }
  const said = ['37,33.9940N', '126,58.6800E', 'Seoul', '2024-03-05', 'iPhone 14 Pro', 'Photos 9.0', 'TITLE'], look = ['tiff:Orientation="6"', '<hdrgm:Version>1.0</hdrgm:Version>']
  const xmp = (more: number) => `<x:xmpmeta xmlns:x="adobe:ns:meta/" x:pad="${'a'.repeat(more)}"><rdf:Description exif:GPSLatitude="37,33.9940N" exif:GPSLongitude="126,58.6800E" tiff:Orientation="6" xmp:CreateDate="2024-03-05T11:22:33+09:00" tiff:Model="iPhone 14 Pro"><photoshop:City>Seoul</photoshop:City><xmp:CreatorTool>Photos 9.0</xmp:CreatorTool><dc:title>TITLE</dc:title><hdrgm:Version>1.0</hdrgm:Version></rdf:Description></x:xmpmeta>`
  for (let more = 0; more < 255; more++) {
    const bytes = gifOf('!\xff\x0bXMP DataXMP', cut(text(xmp(more)))), size = bytes.length; leaveOutPlace(bytes)
    const { pictures, notes } = read(bytes, `cut ${more}`), words = notes.get('XMP DataXMP')!
    assert.equal(pictures, 3); assert.equal(bytes.length, size); gone(text(words), said, `cut ${more}`); stays(text(words), look, `cut ${more}`); assert.ok(notes.has('NETSCAPE2.0'))
  }
  // Adobe's own: uncut, its letters read as lengths, and a tail that ends the block from wherever a reader lands in it.
  const tail = Buffer.concat([Buffer.from([1]), Buffer.from(Array.from({ length: 256 }, (_, index) => 255 - index)), Buffer.from([0])])
  for (const head of ['', '<?xpacket begin="\xef\xbb\xbf" id="W5M0MpCehiHzreSzNTczkc9d"?>', '\xef\xbb\xbf']) {
    const bytes = gifOf('!\xff\x0bXMP DataXMP', head + xmp(7), tail); leaveOutPlace(bytes); assert.equal(read(bytes, `uncut ${head.length}`).pictures, 3); gone(bytes, said); stays(bytes, look); assert.ok(bytes.includes(tail))
  }
  // ImageMagick's copies of a photo's notes (IPTC, Photoshop's) go whole; a block of any other program stays as it is.
  const bytes = gifOf('!\xff\x0bMGKIPTC0000', cut(text(`\x1c\x02\x5a\0\x05Seoul${'b'.repeat(300)}`)), '!\xff\x0bMGK8BIM0000', cut(text('8BIM\x04\x04\0\0Seoul')), '!\xff\x0bICCRGBG1012', cut(text('PROFILE'))); leaveOutPlace(bytes)
  const { pictures, notes } = read(bytes, 'ImageMagick'); assert.equal(pictures, 3); gone(bytes, ['Seoul', '8BIM\x04']); assert.equal(notes.get('ICCRGBG1012'), 'PROFILE')
})
// contracts/622 덧 6 (the review, 12-25 18:03:11): what a picture says in words — its title, its text, its keywords, the names of the faces in it — goes too:
// the person who sends it cannot see any of it. A song keeps its own (덧 4 B).
test('T-13 a picture\'s hidden words go, name by name: EXIF, IPTC, XMP, a PNG\'s and a GIF\'s; HDR, a photo that moves, a round photo and the colours stay', () => {
  const names = ['dc:title', 'dc:description', 'dc:subject', 'dc:format', 'photoshop:Headline', 'photoshop:CaptionWriter', 'photoshop:Instructions', 'photoshop:Urgency', 'Iptc4xmpCore:Scene', 'Iptc4xmpCore:AltTextAccessibility', 'Iptc4xmpExt:PersonInImage', 'Iptc4xmpExt:Event', 'lr:hierarchicalSubject', 'lr:weightedFlatSubject',
    'mwg-rs:Regions', 'mwg-kw:Keywords', 'MP:RegionInfo', 'MPRI:Regions', 'MPReg:PersonDisplayName', 'digiKam:TagsList', 'digiKam:CaptionsAuthorNames', 'acdsee:caption', 'acdsee:categories', 'xmp:Label', 'xmp:Rating', 'xmpRights:Owner', 'xmpRights:UsageTerms', 'GPano:FirstPhotoDate', 'GPano:LastPhotoDate', 'GPano:CaptureSoftware', 'GPano:StitchingSoftware']
  const kept = ['hdrgm:Version="1.0"', 'apdi:NativeFormat="1278226488"', 'HDRGainMap:HDRGainMapVersion="65536"', 'GCamera:MotionPhoto="1"', 'GCamera:MotionPhotoPresentationTimestampUs="51234"', '<Container:Directory>', 'Item:Semantic="MotionPhoto"', 'Item:Length="1234"', 'GPano:ProjectionType="equirectangular"', 'GPano:FullPanoWidthPixels="8000"', 'GPano:UsePanoramaViewer="True"', 'tiff:Orientation="6"', 'exif:ColorSpace="65535"', 'xmlns:dc="http://purl.org/dc/elements/1.1/"']
  const words = names.map((_name, index) => `HIDDEN-${index}-WORD`), about = (order: boolean) => names.map((name, index) => (index % 2 === 0) === order ? `${name}="${words[index]}"` : ''), inside = (order: boolean) => names.map((name, index) => (index % 2 === 0) === order ? '' : `<${name}><rdf:Bag><rdf:li>${words[index]}</rdf:li></rdf:Bag></${name}>`)
  const face = '<mwg-rs:Regions rdf:parseType="Resource"><mwg-rs:RegionList><rdf:Bag><rdf:li><rdf:Description mwg-rs:Name="FACE-NAME" mwg-rs:Type="Face"><mwg-rs:Area stArea:x="0.5"/></rdf:Description></rdf:li></rdf:Bag></mwg-rs:RegionList></mwg-rs:Regions>'
  const keywords = '<mwg-kw:Keywords><mwg-kw:Hierarchy><rdf:Bag><rdf:li mwg-kw:Keyword="KEY-ONE"><mwg-kw:Children><rdf:Bag><rdf:li mwg-kw:Keyword="KEY-TWO"><mwg-kw:Children><rdf:Bag><rdf:li mwg-kw:Keyword="KEY-THREE"/></rdf:Bag></mwg-kw:Children></rdf:li></rdf:Bag></mwg-kw:Children></rdf:li></rdf:Bag></mwg-kw:Hierarchy></mwg-kw:Keywords>'
  const xmpOf = (order: boolean) => `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF><rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/" ${about(order).join(' ')} hdrgm:Version="1.0" apdi:NativeFormat="1278226488" HDRGainMap:HDRGainMapVersion="65536" GCamera:MotionPhoto="1" GCamera:MotionPhotoPresentationTimestampUs="51234" GPano:ProjectionType="equirectangular" GPano:FullPanoWidthPixels="8000" GPano:UsePanoramaViewer="True" tiff:Orientation="6" exif:ColorSpace="65535">${inside(order).join('')}${face}${keywords}<Container:Directory><rdf:Seq><rdf:li><Container:Item Item:Mime="video/mp4" Item:Semantic="MotionPhoto" Item:Length="1234"/></rdf:li></rdf:Seq></Container:Directory></rdf:Description></rdf:RDF></x:xmpmeta>`
  const wide = (value: string) => Buffer.from(`${value}\0`, 'utf16le'), exifWords = ['EXIF-TEXT', 'EXIF-COMMENT', 'EXIF-PAGE'], xp = ['XP-TITLE', 'XP-COMMENT', 'XP-KEYWORDS', 'XP-SUBJECT']
  const exif = () => tiff({ first: [[0x010d, 2, 'EXIF-PAGE'], [0x010e, 2, 'EXIF-TEXT'], [0x0112, 3, 6], [0x011a, 5, be32(72, 1)], [0x8769, 4, '@exif'], [0x9c9b, 1, wide(xp[0]!)], [0x9c9c, 1, wide(xp[1]!)], [0x9c9e, 1, wide(xp[2]!)], [0x9c9f, 1, wide(xp[3]!)]], exif: [[0x829a, 5, be32(1, 100)], [0x9286, 7, 'ASCII\0\0\0EXIF-COMMENT'], [0xa001, 3, 1]] })
  const sets: [number, string][] = [[5, 'IPTC-TITLE'], [15, 'IPTC-KIND'], [25, 'IPTC-KEY'], [40, 'IPTC-HOW'], [105, 'IPTC-HEAD'], [118, 'IPTC-WHOM'], [120, 'IPTC-TEXT'], [122, 'IPTC-WHO']], iptcWords = sets.map(([, value]) => value)
  const none = (bytes: Buffer, all: string[], where: string) => { gone(bytes, all, where); for (const word of xp) assert.ok(!bytes.includes(Buffer.from(word, 'utf16le')), `${where} still says ${word}`) }
  const hidden = [...words, 'FACE-NAME', 'KEY-ONE', 'KEY-TWO', 'KEY-THREE', ...exifWords, ...iptcWords]
  for (const order of [true, false]) {
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8]), segment(0xe1, 'Exif\0\0', exif()), segment(0xe1, 'http://ns.adobe.com/xap/1.0/\0', xmpOf(order)), segment(0xed, iptc(...sets)), segment(0xfe, 'JPEG-COMMENT'), segment(0xe2, 'ICC_PROFILE\0COLOUR'), picture]), size = jpeg.length
    leaveOutPlace(jpeg); none(jpeg, [...hidden, 'JPEG-COMMENT'], 'jpeg'); stays(jpeg, [...kept, 'ICC_PROFILE'], 'jpeg'); assert.equal(jpeg.length, size); assert.ok(jpeg.subarray(-picture.length).equals(picture))
    assert.deepEqual([...tags(jpeg, jpeg.indexOf('Exif\0\0') + 6).keys()].sort((a, b) => a - b), [0x0112, 0x011a, 0x829a, 0x8769, 0xa001])
    const heic = Buffer.concat([box('ftyp', 'heic', be32(0), 'mif1heic'), box('meta', be32(0), box('hdlr', be32(0, 0), 'pict', Buffer.alloc(13))), box('mdat', 'IMAGE', be32(6), 'Exif\0\0', exif(), xmpOf(order), 'IMAGE-END')]); leaveOutPlace(heic); none(heic, hidden, 'heic'); stays(heic, [...kept, 'IMAGE-END'], 'heic')
    const drawn = tiff({ first: [[0x010e, 2, 'EXIF-TEXT'], [0x0112, 3, 6], [0x02bc, 1, text(xmpOf(order))], [0x83bb, 7, iptc(...sets).subarray(26)]] }); leaveOutPlace(drawn); gone(drawn, hidden, 'tiff'); stays(drawn, kept, 'tiff')
  }
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', Buffer.alloc(13, 1)), chunk('iCCP', 'COLOUR'), chunk('pHYs', Buffer.alloc(9, 3)), ...['Title', 'Description', 'Comment', 'Disclaimer', 'Warning', 'parameters', 'Anything Else'].map(name => chunk('tEXt', `${name}\0PNG-WORDS`)), chunk('iTXt', 'Description\0\0\0ko\0\0PNG-WORDS'), chunk('zTXt', Buffer.concat([text('Comment\0\0'), deflateSync(text('PNG-WORDS'))])),
    chunk('iTXt', `XML:com.adobe.xmp\0\0\0\0\0${xmpOf(true)}`), chunk('zTXt', 'Raw profile type icc\0\0COLOUR-OLD'), chunk('IDAT', 'IMAGE'), chunk('IEND', '')]), size = png.length
  leaveOutPlace(png); gone(png, ['PNG-WORDS', 'Title', 'Comment', 'Description\0', 'parameters', ...words, 'FACE-NAME'], 'png'); stays(png, ['iCCP', 'pHYs', 'COLOUR-OLD', 'IMAGE', ...kept], 'png'); assert.equal(png.length, size)
  for (let at = 8; at < png.length;) { const length = png.readUInt32BE(at); assert.equal(png.readUInt32BE(at + 8 + length), crc(png.subarray(at + 4, at + 8 + length))); at += 12 + length }
  // A GIF's comment is a block that only a walk finds: the same two bytes in a picture's own data are the picture's.
  const drawn = Buffer.from([0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 6, 0x21, 0xfe, 3, 0x41, 0x42, 0x43, 0]), gif = joined(['GIF89a', Buffer.from([1, 0, 1, 0, 0x80, 0, 0, 0, 0, 0, 255, 255, 255]), '!\xfe\x0bGIF-COMMENT\x04MORE\0', drawn, '!\xfe\x0bGIF-COMMENT\0', drawn, ';']), before = Buffer.from(gif)
  leaveOutPlace(gif); gone(gif, ['GIF-COMMENT', 'MORE'], 'gif'); assert.equal(gif.length, before.length); assert.equal(gif.indexOf(drawn), before.indexOf(drawn)); assert.equal(gif.lastIndexOf(drawn), before.lastIndexOf(drawn)); assert.equal(gif[21], 0x0b, 'each piece\'s length stays')
})

test('T-14 a filmed video\'s title, text and keywords go as well; a song\'s stay', () => {
  const plain = (type: string) => box(type, be32(0), be16(0x15c7), 'FILM-WORDS\0'), names = ['title', 'description', 'comment', 'keywords', 'displayname', 'information', 'artist', 'full-frame-rate-playback-intent'].map(name => `com.apple.quicktime.${name}`)
  const keyed = box('meta', box('hdlr', be32(0, 0), 'mdta', Buffer.alloc(13)), box('keys', be32(0, names.length), ...names.map(name => box('mdta', name))), box('ilst', ...names.map((_name, index) => { const value = index === names.length - 1 ? 'RATE-1' : 'FILM-WORDS'; return Buffer.concat([be32(value.length + 24, index + 1), data(value)]) })))
  const items = () => ['\u00a9nam', '\u00a9cmt', '\u00a9des', 'desc', 'ldes', 'keyw', '\u00a9ART', 'aART'].map(type => box(type, data('FILM-WORDS')))
  const film = movie('mp42', at => [track('vide', at, 7, box('avc1', 'X')), track('soun', at + 8, 9, mp4a())], box('udta', ...['\u00a9nam', '\u00a9cmt', '\u00a9des', '\u00a9inf', '\u00a9ART'].map(type => box(type, quick('FILM-WORDS'))), ...['titl', 'dscp', 'kywd', 'perf'].map(plain), box('chpl', 'CHAPTERS'), tunes(...items(), box('covr', data('COVER')))), keyed), size = film.length
  leaveOutPlace(film); gone(film, ['FILM-WORDS'], 'film'); stays(film, ['CHAPTERS', 'COVER', 'RATE-1', 'PICTURE-AND-SOUND', 'CONFIG']); assert.equal(film.length, size)
  const song = movie('M4A ', at => [track('soun', at, 17, mp4a())], box('udta', tunes(...items()))); leaveOutPlace(song); assert.equal(song.toString('latin1').split('FILM-WORDS').length - 1, 3, 'a song\'s title and its two artists')
})
// What the two phones leave out beyond the contract's own list, for the same reason (the board, 12-25 18:07:01 and 18:10:51): the same three ways round.
test('T-15 the rest that says it in another place: EXIF 3\'s titles and programs, Windows\' stars, a HEIC\'s own words and times, a maker or a model under any name', () => {
  const names = ['tiff:ImageDescription', 'exif:UserComment', 'exifEX:ImageTitle', 'exifEX:Photographer', 'exifEX:ImageEditor', 'exifEX:CameraFirmware', 'exifEX:RAWDevelopingSoftware', 'exifEX:ImageEditingSoftware', 'exifEX:MetadataEditingSoftware', 'MicrosoftPhoto:LastKeywordXMP', 'MicrosoftPhoto:DateAcquired', 'VendorInfo:Model', 'VendorInfo:Manufacturer', 'drone-dji:Model', 'Device:Make', 'aux:ImageNumber']
  const xmpOf = `<x:xmpmeta><rdf:Description ${names.map((name, index) => index % 2 ? '' : `${name}="ALSO-${index}-WORD"`).join(' ')} hdrgm:Version="1.0" tiff:Orientation="6">${names.map((name, index) => index % 2 ? `<${name}>ALSO-${index}-WORD</${name}>` : '').join('')}</rdf:Description></x:xmpmeta>`
  const exif = tiff({ first: [[0x0112, 3, 6], [0x011d, 2, 'ALSO-PAGE'], [0x4746, 3, 4], [0x4749, 3, 75], [0x9211, 4, 8458], [0x8769, 4, '@exif']], exif: [[0x829a, 5, be32(1, 100)], ...[0xa436, 0xa437, 0xa438, 0xa439, 0xa43a, 0xa43b, 0xa43c].map(tag => [tag, 2, `ALSO-${tag}`] as [number, number, string])] })
  const property = box('ipco', box('ispe', be32(0, 4032, 3024)), box('udes', be32(0), 'ko\0ALSO-NAME\0ALSO-TEXT\0ALSO-KEYS\0'), box('crtt', be32(0, 0x11223344, 0x55667788)), box('mdft', be32(0, 0x11223344, 0x55667788)), box('colr', 'nclxCOLOUR')), heic = Buffer.concat([box('ftyp', 'heic', be32(0), 'mif1heic'), box('meta', be32(0), box('hdlr', be32(0, 0), 'pict', Buffer.alloc(13)), box('iprp', property, box('ipma', be32(0, 1), 'WHICH'))), box('mdat', 'IMAGE', be32(6), 'Exif\0\0', exif, xmpOf)]), before = Buffer.from(heic)
  leaveOutPlace(heic); gone(heic, ['ALSO-'], 'heic'); stays(heic, ['hdrgm:Version="1.0"', 'tiff:Orientation="6"', 'nclxCOLOUR', 'WHICH', 'IMAGE']); assert.ok(!heic.includes(be32(0x11223344))); assert.equal(heic.length, before.length)
  // Its properties are called by their number, so each stays in its place, of its own kind and empty.
  for (const type of ['ispe', 'udes', 'crtt', 'mdft', 'colr']) assert.equal(heic.indexOf(type), before.indexOf(type), type)
  assert.deepEqual([...tags(heic, heic.indexOf('Exif\0\0') + 6).keys()].sort((a, b) => a - b), [0x0112, 0x829a, 0x8769])
})

// The three apps' lists laid side by side (the review, 12-25 19:13:47: the two that leave less out follow the one that leaves more out; «기기마다 다르면 안 된다»).
test('T-16 the same names as on the phones: a raw file\'s first name, a day or a maker under any program\'s name, a film\'s last few', () => {
  const exif = tiff({ first: [[0x000b, 2, 'ALSO-PROCESSOR'], [0x0112, 3, 6], [0xc68b, 1, text('ALSO-RAWNAME.DNG')]] }), photo = Buffer.concat([Buffer.from([0xff, 0xd8]), segment(0xe1, 'Exif\0\0', exif), picture]); leaveOutPlace(photo); gone(photo, ['ALSO-'], 'EXIF')
  const names = ['drone-dji:DateTime', 'Vendor:DateTimeOriginal', 'Vendor:OffsetTimeOriginal', 'Vendor:SubSecTimeOriginal', 'Vendor:SubsecTime', 'crs:RawFileName', 'GCreations:CameraBurstID', 'Vendor:BurstID', 'Device:Maker', 'Vendor:CameraModel', 'Vendor:LensMake', 'Vendor:HostComputer', 'Vendor:Firmware', 'Vendor:Artist', 'Vendor:Copyright', 'Vendor:OwnerName', 'Vendor:Software', 'Vendor:MakerNote', 'Vendor:maker_note', 'xapRights:Owner', 'MicrosoftPhoto_1_:LensModel', 'aux:LensDistortInfo']
  const said = `<x:xmpmeta xmlns:Vendor="urn:v"><rdf:Description ${names.map((name, index) => index % 2 ? '' : `${name}="ALSO-${index}-WORD"`).join(' ')} hdrgm:Version="1.0" tiff:Orientation="6" Item:Length="5" GPano:FullPanoWidthPixels="8">${names.map((name, index) => index % 2 ? `<${name}>ALSO-${index}-WORD</${name}>` : '').join('')}</rdf:Description></x:xmpmeta>`
  const words = Buffer.concat([Buffer.from([0xff, 0xd8]), segment(0xe1, 'http://ns.adobe.com/xap/1.0/\0', said), picture]); leaveOutPlace(words)
  for (const [index, name] of names.entries()) assert.ok(!words.includes(`ALSO-${index}-WORD`), name)
  stays(words, ['xmlns:Vendor="urn:v"', 'hdrgm:Version="1.0"', 'tiff:Orientation="6"', 'Item:Length="5"', 'GPano:FullPanoWidthPixels="8"'])
  // A RAW picture's own XML names the camera its colours need, as its EXIF does.
  const raw = Buffer.concat([tiff({ first: [[0xc612, 1, Buffer.from([1, 4, 0, 0])], [0x0110, 2, 'TESTMODEL']] }), text('<x:xmpmeta tiff:Model="XMPMODEL" exif:DateTimeOriginal="2024-03-05" aux:SerialNumber="BODY-123"></x:xmpmeta>')]); leaveOutPlace(raw); stays(raw, ['TESTMODEL', 'XMPMODEL'], 'RAW'); gone(raw, ['2024', 'BODY-123'], 'RAW')
  const film = movie('mp42', at => [track('vide', at, 7, box('avc1', 'X')), track('soun', at + 8, 9, mp4a())], box('udta', tunes(...['\u00a9key', '@day', '@mod', 'manu', 'modl', 'date', 'cmnm', 'saut'].map(type => box(type, data('FILM-WORDS'))))), keyed([['com.apple.quicktime.comments', 'FILM-WORDS'], ['com.apple.quicktime.performer', 'FILM-WORDS'], ['com.apple.quicktime.full-frame-rate-playback-intent', 'RATE-1']])); leaveOutPlace(film); gone(film, ['FILM-WORDS'], 'film'); stays(film, ['RATE-1', 'PICTURE-AND-SOUND'])
  for (const place of ['HOME(126.97, 37.56, 19)', '$GPRMC,112233,A,3733.99,N,12658.68,E']) { const beside = movie('mp42', at => [track('vide', at, 7, box('avc1', 'X')), track('text', at + 17, place.length, box('tx3g', 'X'))]), at = beside.indexOf('PICTURE-AND-SOUND') + 17, whole = Buffer.concat([beside.subarray(0, at), text(place), beside.subarray(at)]); whole.writeUInt32BE(25 + place.length, at - 25); leaveOutPlace(whole); assert.ok(!whole.includes(place), place) }
})
const keyed = (pairs: [name: string, value: string][]) => box('meta', box('hdlr', be32(0, 0), 'mdta', Buffer.alloc(13)), box('keys', be32(0, pairs.length), ...pairs.map(([name]) => box('mdta', name))), box('ilst', ...pairs.map(([, value], index) => Buffer.concat([be32(value.length + 24, index + 1), data(value)]))))
// A film's numbered notes: one taken out keeps its number and its room, for a player that gives the whole film up over a number without a name.
test('T-17 what a numbered note said goes, the note itself and its number stay', () => {
  const pairs: [string, string][] = [['com.apple.quicktime.location.ISO6709', '+37.5670+126.9780/'], ['com.apple.quicktime.make', 'TESTMAKE'], ['com.apple.quicktime.full-frame-rate-playback-intent', 'RATE-1'], ['com.apple.quicktime.creationdate', '2024-03-05T11:22:33+0900']]
  for (const kind of ['film', 'sound']) {
    const bytes = movie(kind === 'film' ? 'qt  ' : 'M4A ', at => [track(kind === 'film' ? 'vide' : 'soun', at, 17, box('avc1', 'X'))], keyed([...pairs, ['com.apple.quicktime.title', 'THE TITLE']])), before = Buffer.from(bytes); leaveOutPlace(bytes)
    gone(bytes, ['37.5670', 'TESTMAKE', '2024', 'location', 'creationdate', kind === 'film' ? 'THE TITLE' : 'RATE-1'], kind); stays(bytes, [kind === 'film' ? 'RATE-1' : 'THE TITLE'], kind); assert.equal(bytes.length, before.length)
    const list = before.indexOf('ilst'); for (let item = list + 4, number = 1; number <= 5; number++) { assert.equal(bytes.readUInt32BE(item + 4), number, `${kind} ${number}`); assert.equal(bytes.toString('latin1', item + 12, item + 16), 'data'); item += bytes.readUInt32BE(item) }
  }
})
test('T-18 a song keeps the names that make it a song, and nothing no list of ours knows of: MP3 from before its sound to behind it, WAV, M4A', () => {
  const frame = (name: string, value: string) => joined([name, be32(value.length), be16(0), value]), w = '\0', apeItem = (name: string, value: string) => { const out = Buffer.alloc(8); out.writeUInt32LE(value.length); return joined([out, `${name}\0${value}`]) }
  const frames = [frame('TIT2', `${w}THE SONG`), frame('COMM', `${w}engSHOP-NOTE`), frame('TXXX', `${w}purchaser\0SHOP-BUYER`), frame('WXXX', `${w}SHOP-LINK`), frame('GEOB', `${w}SHOP-OBJECT`), frame('XXXX', 'SHOP-OWN'), frame('TPE1', ''), frame('COMM', `${w}engiTunSMPB\0 00000 GAPLESS`), frame('TYER', `${w}2019`), frame('APIC', `${w}THE COVER`)], body = Buffer.concat([...frames, Buffer.alloc(20)])
  const items = [apeItem('Title', 'THE TITLE'), apeItem('Comment', 'SHOP-NOTE'), apeItem('Purchase Owner', 'SHOP-BUYER'), apeItem('Year', '2024-03-05'), apeItem('REPLAYGAIN_TRACK_GAIN', '-6 dB')], foot = Buffer.alloc(32); foot.write('APETAGEX', 0, 'latin1'); foot.writeUInt32LE(2000, 8); foot.writeUInt32LE(Buffer.concat(items).length + 32, 12); foot.writeUInt32LE(items.length, 16)
  const old = Buffer.alloc(128); old.write('TAG', 0); old.write('OLD TITLE', 3); old.write('OLD ARTIST', 33); old.write('20 3', 93); old.write('SHOP-COMMENT', 97); old[126] = 7; old[127] = 17
  const sound = text('\xff\xfbSOUND-OF-IT'), mp3 = Buffer.concat([text('ID3'), Buffer.from([3, 0, 0, 0, 0, body.length >> 7, body.length & 127]), body, sound, ...items, foot, old]), before = Buffer.from(mp3)
  leaveOutPlace(mp3); gone(mp3, ['SHOP-', '2024', '20 3'], 'mp3'); stays(mp3, ['THE SONG', 'GAPLESS', '2019', 'THE COVER', 'THE TITLE', '-6 dB', 'OLD TITLE', 'OLD ARTIST'], 'mp3'); assert.equal(mp3.length, before.length); assert.equal(mp3.indexOf(sound), before.indexOf(sound)); assert.deepEqual([...mp3.subarray(-3)], [0, 7, 17], 'its turn and its kind')
  // A song that begins with its sound at once has the same behind it. A text that begins with those two bytes (UTF-16) is no song.
  const bare = Buffer.concat([sound, old]); leaveOutPlace(bare); gone(bare, ['SHOP-']); stays(bare, ['OLD TITLE']); const note = Buffer.concat([text('\xff\xfe'), old]), same = Buffer.from(note); leaveOutPlace(note); assert.ok(note.equals(same))
  const riff = (type: string, value: Buffer | string) => { const body = joined([value]), length = Buffer.alloc(4); length.writeUInt32LE(body.length); return Buffer.concat([text(type), length, body, Buffer.alloc(body.length % 2)]) }
  const wav = riff('RIFF', joined(['WAVE', riff('fmt ', Buffer.alloc(16, 1)), riff('umid', 'SHOP-1'), riff('LIST', joined(['INFO', riff('INAM', 'THE SONG'), riff('ICMT', 'SHOP-NOTE'), riff('ICOP', 'SHOP-PERSON'), riff('ICRD', '2019')])), riff('cue ', 'CUES'), riff('data', 'SOUND')])); leaveOutPlace(wav); gone(wav, ['SHOP-']); stays(wav, ['THE SONG', '2019', 'CUES', 'SOUND'])
  const song = movie('M4A ', at => [track('soun', at, 17, mp4a())], box('udta', box('SHOP', 'SHOP-OWN'), tunes(box('\u00a9nam', data('THE SONG')), box('\u00a9cmt', data('SHOP-NOTE')), box('desc', data('SHOP-WORDS')), box('sosn', data('SHOP-SHOW')), box('\u00a9wrk', data('THE WORK')), freeform('PURCHASER', 'SHOP-BUYER'))), box('uuid', Buffer.alloc(16, 3), 'SHOP-UUID')), end = Buffer.concat([song, box('uuid', Buffer.alloc(16, 3), 'SHOP-UUID')]); leaveOutPlace(end); gone(end, ['SHOP-'], 'm4a'); stays(end, ['THE SONG', 'THE WORK', 'PICTURE-AND-SOUND', 'CONFIG'], 'm4a')
})
test('T-19 a row of pictures in one file (a HEIC\'s, an AVIF\'s), which has no sound and no film, is still a picture: its own notes stay whole', () => {
  const row = Buffer.concat([movie('avis', at => [track('pict', at, 17, box('av01', 'X'))]), box('meta', be32(0), box('hdlr', be32(0, 0), 'pict', Buffer.alloc(13)), box('iprp', box('ipco', box('ispe', be32(0, 40, 30))), box('ipma', 'WHICH')))]), before = Buffer.from(row)
  leaveOutPlace(row); stays(row, ['PICTURE-AND-SOUND', 'ispe', 'WHICH', 'av01']); assert.equal(row.indexOf('meta'), before.indexOf('meta')); assert.ok(!row.includes(day))
})
