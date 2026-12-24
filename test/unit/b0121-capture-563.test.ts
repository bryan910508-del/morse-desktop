import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { AttachmentStaging } from '../../src/main/media/attachment-staging'
import { leaveOutPlace, leaveOutVideoMetadata } from '../../src/main/media/capture-metadata'

// #563 (the review 12-23; iOS and Android the same): what a person sends tells where it was made. Measured on this app's own Mac
// export: the place (udta/loci) and the capture time went into the file sent; a small video, and every video on Windows, went out
// as picked, and a HEIC chosen as a photo went as the original file.
const u32 = (...values: number[]) => { const out = Buffer.alloc(values.length * 4); values.forEach((value, index) => out.writeUInt32BE(value, index * 4)); return out }
const box = (type: string, ...parts: (Buffer | string)[]) => { const body = Buffer.concat(parts.map(part => typeof part === 'string' ? Buffer.from(part, 'latin1') : part)); return Buffer.concat([u32(body.length + 8), Buffer.from(type, 'latin1'), body]) }
const times = (type: string, rest: number) => box(type, u32(0, 0x11223344, 0x55667788), Buffer.alloc(rest, 9))
const place = '+12.3456+065.4321/', stamp = Buffer.from('1122334455667788', 'hex')
function movie(): { bytes: Buffer; picture: Buffer } {
  const picture = Buffer.from('PICTURE-SAMPLES'), timed = Buffer.from('+12.3456+065.4321/TIMED'), ftyp = box('ftyp', 'qt  ', u32(0), 'qt  '), base = ftyp.length + 8
  const mdat = box('mdat', picture, timed, picture)
  const track = (handler: string, chunks: number[], size: number, ...notes: Buffer[]) => box('trak', times('tkhd', 72), ...notes,
    box('mdia', times('mdhd', 12), box('hdlr', u32(0), 'mhlr', handler, Buffer.alloc(12)), box('minf', box('stbl', box('stsz', u32(0, size, chunks.length)), box('stsc', u32(0, 1, 1, 1, 1)), box('stco', u32(0, chunks.length, ...chunks))))))
  const moov = box('moov', times('mvhd', 80), track('vide', [base, base + picture.length + timed.length], picture.length, box('udta', box('name', 'TESTMODEL'))), track('meta', [base + picture.length], timed.length),
    box('udta', box('\u00a9xyz', place), box('loci', place)), box('meta', box('ilst', box('\u00a9xyz', box('data', u32(1, 0), place)), box('\u00a9day', box('data', u32(1, 0), '2001-02-03 TESTMAKE')))))
  return { bytes: Buffer.concat([ftyp, mdat, moov]), picture }
}
const says = (bytes: Buffer) => ['+12.3456', '2001-02-03', 'TESTMAKE', 'TESTMODEL', 'TIMED'].filter(word => bytes.includes(word)).concat(bytes.includes(stamp) ? ['time'] : [])

test('#563 a video says no place, moment or device, and keeps its size and its samples', () => {
  const { bytes, picture } = movie(), size = bytes.length
  assert.equal(says(bytes).length, 6)
  leaveOutVideoMetadata(bytes)
  assert.deepEqual(says(bytes), []); assert.equal(bytes.length, size)
  assert.equal(bytes.indexOf(picture), 28); assert.ok(bytes.lastIndexOf(picture) > 28); assert.ok(bytes.includes('vide'))
  // Cut short or nonsense: nothing thrown.
  for (let end = 0; end < size; end += 7) leaveOutVideoMetadata(movie().bytes.subarray(0, end))
})

function exif(little: boolean): Buffer {
  const out = Buffer.alloc(120, 0), w16 = (value: number, at: number) => little ? out.writeUInt16LE(value, at) : out.writeUInt16BE(value, at), w32 = (value: number, at: number) => little ? out.writeUInt32LE(value, at) : out.writeUInt32BE(value, at)
  out.write(little ? 'II*\0' : 'MM\0*', 0, 'latin1'); w32(8, 4); w16(2, 8)
  w16(0x0110, 10); w16(2, 12); w32(4, 14); out.write('CAM\0', 18, 'latin1')
  w16(0x8825, 22); w16(4, 24); w32(1, 26); w32(40, 30)
  w16(2, 40); w16(1, 42); w16(2, 44); w32(2, 46); out.write('N\0', 50, 'latin1'); w16(2, 54); w16(5, 56); w32(3, 58); w32(80, 62)
  for (const [index, value] of [37, 1, 34, 1, 5678, 100].entries()) w32(value, 80 + index * 4)
  return out
}
const xmp = `<x:xmpmeta><rdf:Description exif:GPSLatitude="37,34N" photoshop:City='SEOUL-X' tiff:Model="CAM"/><exif:GPSLongitude>126,58E</exif:GPSLongitude></x:xmpmeta>`

test('#563 a picture that goes as a file says no place; what it is stays', () => {
  for (const little of [true, false]) {
    const heic = Buffer.concat([box('ftyp', 'heic', u32(0), 'mif1heic'), box('meta', u32(0), box('hdlr', u32(0, 0), 'pict', Buffer.alloc(12))), box('mdat', 'IMAGE', u32(6), 'Exif\0\0', exif(little), xmp, 'IMAGE')])
    const before = Buffer.from(heic); leaveOutPlace(heic)
    assert.equal(heic.length, before.length)
    for (const word of ['37,34N', '126,58E', 'SEOUL-X']) assert.ok(before.includes(word) && !heic.includes(word), word)
    const at = heic.indexOf('Exif\0\0') + 6
    assert.ok(heic.subarray(at + 40, at + 104).every(byte => byte === 0), 'the GPS directory and its values')
    assert.deepEqual(heic.subarray(0, at + 40), before.subarray(0, at + 40), 'the picture and the rest of the EXIF'); assert.ok(heic.includes('tiff:Model="CAM"')); assert.ok(heic.includes('pict'))
  }
  const other = Buffer.from(`%PDF-1.7 ${xmp} II*\0`), kept = Buffer.from(other); leaveOutPlace(other)
  assert.deepEqual(other, kept, 'nothing but a picture is touched')
})

test('#563 picked as a photo or a video: left out before it is measured; picked «파일로»: only its place (#622)', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'morse-563-')), path = join(folder, 'v.mov'), staged = async (mode: 'media' | 'file') => {
    const staging = new AttachmentStaging(); const draft = await staging.pick('chat1', mode, () => true, async () => [path])
    const { parts } = staging.prepare('me', 'chat1', draft!.id, '', draft!.items.map(item => item.id)); return Buffer.from(parts[0]!.bytes) }
  try {
    writeFileSync(path, movie().bytes)
    assert.deepEqual(says(await staged('media')), []); assert.deepEqual(says(await staged('file')), ['2001-02-03', 'TESTMAKE', 'TESTMODEL', 'time'])
  } finally { rmSync(folder, { recursive: true, force: true }) }
})

test('#563 the Mac export and both kinds of story', () => {
  const read = (file: string) => readFileSync(file, 'utf8')
  assert.match(read('native/morse-media/main.swift'), /session\.shouldOptimizeForNetworkUse = true\n\s+leaveOutCaptureMetadata\(session\)/)
  assert.match(read('native/morse-media/main.swift'), /metadataItemFilter = \.forSharing\(\)[\s\S]{0,420}session\.metadata = \[software\]/)
  assert.match(read('src/main/platform/story-video-inputs.ts'), /leaveOutVideoMetadata\(value\)\n\s+const info = storyVideoHeaders\(value\)/)
  assert.match(read('src/main/index.ts'), /if \(kind === 'video'\) leaveOutVideoMetadata\([^\n]*\n\s+return session\.channelStories\.publish\(/)
})
