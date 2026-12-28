import assert from 'node:assert/strict'
import { test } from 'node:test'
import { leaveOutPlace, leaveOutToSend } from '../../src/main/media/capture-metadata'

// contracts/622-place-out-of-files.md 덧 8 (the review 12-25, the three apps' erasers read side by side): what was left in rare files. All files here are made up.
const text = (value: string) => Buffer.from(value, 'latin1')
const be32 = (...values: number[]) => { const out = Buffer.alloc(values.length * 4); values.forEach((value, index) => out.writeUInt32BE(value >>> 0, index * 4)); return out }
const be16 = (...values: number[]) => { const out = Buffer.alloc(values.length * 2); values.forEach((value, index) => out.writeUInt16BE(value, index * 2)); return out }
const le32 = (value: number) => { const out = Buffer.alloc(4); out.writeUInt32LE(value); return out }
const joined = (...parts: (Buffer | string)[]) => Buffer.concat(parts.map(part => typeof part === 'string' ? text(part) : part))
const box = (type: string, ...parts: (Buffer | string)[]) => { const body = joined(...parts); return joined(be32(body.length + 8), type, body) }
const segment = (marker: number, ...parts: (Buffer | string)[]) => { const body = joined(...parts); return joined(Buffer.from([0xff, marker]), be16(body.length + 2), body) }
const start = Buffer.from([0xff, 0xd8]), pixels = joined(segment(0xda, Buffer.alloc(10, 1)), Buffer.from([0x12, 0xff, 0x00, 0x34, 0xff, 0xd9])), jpeg = (...parts: (Buffer | string)[]) => joined(start, ...parts, pixels)
const xap = (words: string) => segment(0xe1, `http://ns.adobe.com/xap/1.0/\0${words}`)
// The words that must be gone, and those that must stand; the size is the file's own.
const sent = (bytes: Buffer, gone: string[], kept: (string | Buffer)[], as = 'image'): Buffer => {
  const before = Buffer.from(bytes); for (const word of [...gone, ...kept]) assert.ok(before.includes(word, 0, 'latin1'), `the file itself says ${word}`)
  leaveOutToSend(bytes, as); assert.equal(bytes.length, before.length)
  assert.deepEqual([gone.filter(word => bytes.includes(word, 0, 'latin1')), kept.filter(word => !bytes.includes(word, 0, 'latin1'))], [[], []]); return bytes
}

test('an older Samsung\'s number of the picture stands in APP5', () => {
  sent(jpeg(segment(0xe5, 'ssuniqueid\0SERIAL-OF-ONE'), segment(0xe5, 'RMETA\0COLOUR')), ['SERIAL-OF-ONE'], ['RMETA\0COLOUR', pixels])
})

test('a GoPro\'s own notes (APP6) and an old camera\'s page of words (APP12) say nothing; how finely Photoshop pressed it stays', () => {
  sent(jpeg(segment(0xe6, 'GoPro\0DEVC-SERIAL-GPS5'), segment(0xe6, 'EPPIM\0PRINT'), segment(0xec, '[picture info]\rTimeDate=981173106\rSerialNumber=C123'), segment(0xec, 'Ducky\0\x01\0\x04\0\0\0\x3c')),
    ['DEVC-SERIAL', 'TimeDate', 'C123'], ['EPPIM\0PRINT', 'Ducky\0\x01\0\x04\0\0\0\x3c', pixels])
})

test('the way to the original that a Samsung keeps behind an edited picture is written over; what else stands there, and where, stays', () => {
  const block = (type: number, name: string, data: string) => joined(be16(0), Buffer.from([type & 255, type >> 8]), le32(name.length), name, data)
  const blocks = [block(0x0a01, 'Image_UTC_Data', '1798020672123'), block(0x0ba1, 'PhotoEditor_Re_Edit_Data', '{"originalPath":"\\/storage\\/emulated\\/0\\/DCIM\\/20240305_112233.jpg"}'), block(0x0a41, 'Color_Display_P3', 'P3-COLOUR')]
  const whole = joined(...blocks); let from = 0
  const rows = blocks.map((each, index) => { const row = joined(each.subarray(0, 4), le32(whole.length - from), le32(each.length)); from += blocks[index]!.length; return row })
  const list = joined('SEFH', le32(106), le32(rows.length), ...rows), end = joined(whole, list, le32(list.length), 'SEFT')
  for (const file of [joined(jpeg(), end), joined(box('ftyp', 'heic', be32(0), 'mif1heic'), box('meta', be32(0), box('hdlr', be32(0, 0), 'pict', Buffer.alloc(12))), box('mdat', 'PIXELS'), box('sefd', end))])
    sent(file, ['20240305', 'originalPath', '1798020672123'], ['PhotoEditor_Re_Edit_Data', 'P3-COLOUR', list, 'SEFT'])
  // A list that points nowhere: nothing but what is found by its name is written over.
  const broken = joined(jpeg(), 'KEEP-THIS', 'SEFH', le32(106), le32(1), Buffer.alloc(4), le32(0xffffff), le32(0xffffff), le32(24), 'SEFT'); sent(broken, [], ['KEEP-THIS', 'SEFT'])
})

test('a program\'s way to its project on that computer goes from the XMP', () => {
  const words = '<x:xmpmeta><rdf:RDF><rdf:Description xmpDM:projectName="PROJECT-X" tiff:Orientation="6"><creatorAtom:macAtom creatorAtom:posixProjectPath="/Users/person/a.prproj"/><xmpDM:tapeName>TAPE-7</xmpDM:tapeName></rdf:Description></rdf:RDF></x:xmpmeta>'
  sent(jpeg(xap(words)), ['PROJECT-X', '/Users/person', 'TAPE-7'], ['tiff:Orientation="6"', '</rdf:RDF>'])
})

test('an XMP that begins with its RDF is read too', () => {
  const words = '<rdf:RDF><rdf:Description exif:GPSLatitude="37,34N" xmp:CreateDate="2024-03-05" tiff:Orientation="6"/></rdf:RDF>'
  sent(joined(box('ftyp', 'heic', be32(0), 'mif1heic'), box('meta', be32(0), box('hdlr', be32(0, 0), 'pict', Buffer.alloc(12))), box('mdat', words, 'PIXELS')), ['37,34N', '2024-03-05'], ['tiff:Orientation="6"', 'PIXELS'])
})

test('bytes between two pieces that belong to neither do not end the reading', () => {
  const words = '<x:xmpmeta><rdf:Description exif:GPSLatitude="37,34N"/></x:xmpmeta>'
  for (const between of ['\0\0', 'ab', '\xff\0', '\xff\xff', '\xff\x01', '\xffQ'.slice(0, 1)]) sent(jpeg(segment(0xe0, 'JFIF\0'), between, xap(words), segment(0xfe, 'A WALK'), between, segment(0xdb, 'TABLE')), ['37,34N', 'A WALK'], ['JFIF', 'TABLE', pixels])
  const none = joined(start, 'no more marks here'); leaveOutPlace(none); assert.equal(none.toString('latin1', 2), 'no more marks here')
})

test('a photo that moves: what its film holds is not taken for a picture, and the pictures before and behind it are read', () => {
  // By chance a film's own bytes begin like a picture, with what would be a comment and a page of words in it.
  const chance = joined(start, segment(0xfe, 'FILM-PIXELS-1'), 'xx', segment(0xec, 'FILM-PIXELS-2'), 'yy', segment(0xe6, 'GoPro\0FILM-PIXELS-3'))
  const film = joined(box('ftyp', 'mp42', be32(0), 'isom'), box('moov', box('mvhd', be32(0, 0x11223344), Buffer.alloc(92))), box('mdat', chance)), small = (words: string) => jpeg(segment(0xfe, words))
  sent(joined(small('A WALK'), small('BEFORE'), film, Buffer.from([0, 0, 0, 0x30]), le32(14), small('BEHIND')), ['A WALK', 'BEFORE', 'BEHIND', '\x11\x22\x33\x44'], [chance, 'mp42'])
  // Nor when the picture before it has no end of its own.
  const open = joined(start, segment(0xda, Buffer.alloc(10, 1)), Buffer.from([0x12, 0x34]), film); leaveOutPlace(open); assert.ok(open.includes(chance))
})

test('a film sent as a video says nothing of how it was made (C2PA) either', () => {
  const film = joined(box('ftyp', 'mp42', be32(0), 'isom'), box('uuid', Buffer.from('d8fec3d61b0e483c92975828877ec481', 'hex'), be32(0), 'manifest\0', 'CLAIMDEVICE 2024-03-05'), box('uuid', Buffer.alloc(16, 5), 'ANOTHER-BOX'), box('moov', box('mvhd', be32(0, 1), Buffer.alloc(92))), box('mdat', 'PIXELS'))
  sent(film, ['CLAIMDEVICE'], ['ANOTHER-BOX', 'PIXELS'], 'video')
})

test('one piece that cannot be read goes as it is, and takes no other with it', () => {
  // An entry (IPTC's) whose words are said to lie beyond the file, before the camera's name.
  const entry = (tag: number, type: number, count: number, value: number) => joined(be16(tag, type), be32(count, value))
  const broken = joined('MM\0*', be32(8), be16(2), entry(0x010f, 2, 9, 38), entry(0x83bb, 1, 64, 0x00ffffff), be32(0), 'TESTMAKE\0\0'), exif = joined('Exif\0\0', broken)
  const words = '<x:xmpmeta><rdf:RDF><rdf:Description exif:GPSLatitude="37,34N"/></rdf:RDF></x:xmpmeta>', gone = ['37,34N', 'TESTMAKE']
  sent(jpeg(segment(0xe1, exif), xap(words), segment(0xfe, 'A WALK')), [...gone, 'A WALK'], [pixels])
  sent(joined(box('ftyp', 'heic', be32(0), 'mif1heic'), box('meta', be32(0), box('hdlr', be32(0, 0), 'pict', Buffer.alloc(12))), box('mdat', broken, words, 'PIXELS')), gone, ['PIXELS'])
  sent(joined(broken, words), gone, [])
  const chunk = (type: string, ...parts: (Buffer | string)[]) => { const body = joined(...parts); return joined(be32(body.length), type, body, be32(0)) }
  sent(joined(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', Buffer.alloc(13, 1)), chunk('eXIf', broken), chunk('tEXt', 'Title\0A WALK'), chunk('IDAT', 'PIXELS'), chunk('IEND')), ['TESTMAKE', 'A WALK'], ['PIXELS'])
  const piece = (type: string, body: Buffer) => joined(type, le32(body.length), body, Buffer.alloc(body.length % 2))
  sent(piece('RIFF', joined('WEBP', piece('VP8 ', text('PIXELS')), piece('EXIF', broken), piece('XMP ', text(words)))), gone, ['PIXELS'])
})

test('a Panasonic\'s raw file (RW2) keeps the way it is packed: 0x000b of its first list is that, and the program\'s name anywhere else', () => {
  const le16 = (...values: number[]) => { const out = Buffer.alloc(values.length * 2); values.forEach((value, index) => out.writeUInt16LE(value, index * 2)); return out }
  const entry = (tag: number, type: number, count: number, value: Buffer) => joined(le16(tag, type), le32(count), value), packed = entry(0x000b, 3, 1, le16(34830, 0))
  const file = (mark: string) => joined(mark, le32(8), le16(3), packed, entry(0x0132, 2, 9, le32(68)), entry(0x8769, 4, 1, le32(50)), le32(0), le16(1), entry(0x000b, 2, 4, text('PRG\0')), le32(0), 'THE-DAY-\0', 'PIXELS')
  sent(file('IIU\0'), ['THE-DAY-', 'PRG\0'], [packed, 'PIXELS'])
  sent(file('II*\0'), ['THE-DAY-', 'PRG\0', packed.toString('latin1')], ['PIXELS'])
})
