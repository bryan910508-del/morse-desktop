import assert from 'node:assert/strict'
import { test } from 'node:test'
import { leaveOutPlace } from '../../src/main/media/capture-metadata'

// #958 (iOS on the board, 12-25 18:00:12; the review 18:03:11: into 0.241.64). macOS and iOS write a GIF's XMP in pieces of 255 with each one's length
// before it. Measured on a GIF of macOS's own writer, the cut moved through all 255 places: 0.241.63 broke 33 (no picture left, or one fewer) and 105
// still said where. Every block's length is read here as a reader does, so one written over is seen at once.
const text = (value: string) => Buffer.from(value, 'latin1')
const joined = (parts: (Buffer | string)[]) => Buffer.concat(parts.map(part => typeof part === 'string' ? text(part) : part))
const picture = Buffer.from([0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x4c, 1, 0]), loop = '!\xff\x0bNETSCAPE2.0\x03\x01\0\0\0'
const cut = (words: Buffer) => { const out: Buffer[] = []; for (let at = 0; at < words.length; at += 255) { const piece = words.subarray(at, at + 255); out.push(Buffer.from([piece.length]), piece) } return joined([...out, '\0']) }
const gifOf = (...notes: (Buffer | string)[]) => joined(['GIF89a', Buffer.from([1, 0, 1, 0, 0x80, 0, 0, 0, 0, 0, 255, 255, 255]), loop, ...notes, picture, picture, picture, ';'])
function read(bytes: Buffer, where: string): { pictures: number; notes: Map<string, string> } {
  const notes = new Map<string, string>(), pieces = (from: number): { words: Buffer; end: number } => { const all: Buffer[] = []; let at = from; for (; bytes[at]; at += 1 + bytes[at]!) { assert.ok(at + 1 + bytes[at]! < bytes.length, `${where}: a piece runs past the end`); all.push(bytes.subarray(at + 1, at + 1 + bytes[at]!)) } return { words: Buffer.concat(all), end: at + 1 } }
  let at = 19, pictures = 0
  while (bytes[at] !== 0x3b) {
    if (bytes[at] === 0x2c) { pictures++; at = pieces(at + 11).end } else { assert.equal(bytes[at], 0x21, `${where}: no block at ${at}`); const { words, end } = pieces(at + 14); notes.set(bytes.toString('latin1', at + 3, at + 14), words.toString('latin1')); at = end }
  }
  assert.equal(at, bytes.length - 1, where); return { pictures, notes }
}
const said = ['37,33.9940N', '126,58.6800E', 'Seoul'], look = ['tiff:Orientation="6"', '<dc:title>TITLE</dc:title>']
const xmp = (more: number) => `<x:xmpmeta xmlns:x="adobe:ns:meta/" x:pad="${'a'.repeat(more)}"><rdf:Description exif:GPSLatitude="37,33.9940N" exif:GPSLongitude="126,58.6800E" tiff:Orientation="6"><photoshop:City>Seoul</photoshop:City><dc:title>TITLE</dc:title></rdf:Description></x:xmpmeta>`

test('① a GIF keeps every picture and every piece\'s length, and says no place, wherever its notes are cut', () => {
  for (let more = 0; more < 255; more++) {
    const bytes = gifOf('!\xff\x0bXMP DataXMP', cut(text(xmp(more)))), size = bytes.length; leaveOutPlace(bytes)
    const { pictures, notes } = read(bytes, `cut ${more}`), words = notes.get('XMP DataXMP')!
    assert.equal(pictures, 3); assert.equal(bytes.length, size); assert.ok(notes.has('NETSCAPE2.0'))
    for (const word of said) assert.ok(!words.includes(word), `cut ${more} still says ${word}`)
    for (const word of look) assert.ok(words.includes(word), `cut ${more} lost ${word}`)
  }
})
test('② Adobe\'s own stands uncut before a tail that ends the block: it says no place either, and the tail stays', () => {
  const tail = Buffer.concat([Buffer.from([1]), Buffer.from(Array.from({ length: 256 }, (_, index) => 255 - index)), Buffer.from([0])])
  for (const head of ['', '<?xpacket begin="\xef\xbb\xbf" id="W5M0MpCehiHzreSzNTczkc9d"?>', '\xef\xbb\xbf']) {
    const bytes = gifOf('!\xff\x0bXMP DataXMP', head + xmp(7), tail); leaveOutPlace(bytes)
    assert.equal(read(bytes, `uncut ${head.length}`).pictures, 3); assert.ok(bytes.includes(tail))
    for (const word of said) assert.ok(!bytes.includes(word, 0, 'latin1'), word); for (const word of look) assert.ok(bytes.includes(word, 0, 'latin1'), word)
  }
})
