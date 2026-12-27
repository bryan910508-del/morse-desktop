import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { deflateSync } from 'node:zlib'
import { AttachmentStaging } from '../../src/main/media/attachment-staging'
import { leaveOutPlace, leaveOutVideoMetadata } from '../../src/main/media/capture-metadata'

// #622 (the user 12-23: «뭘로 보내던 촬영위치는 안보여야된다», contracts/622-place-out-of-files.md): «파일로» sent the person's own
// file as it was, with where it was made. Now a picture or a video says no place whatever it is sent as; sent as a file it keeps
// everything else — its size, its day, its camera — and a document is not touched. All files here are made up, places too.
const u32 = (...values: number[]) => { const out = Buffer.alloc(values.length * 4); values.forEach((value, index) => out.writeUInt32BE(value >>> 0, index * 4)); return out }
const u16 = (value: number) => { const out = Buffer.alloc(2); out.writeUInt16BE(value); return out }
const text = (value: string) => Buffer.from(value, 'latin1')
const box = (type: string, ...parts: (Buffer | string)[]) => { const body = Buffer.concat(parts.map(part => typeof part === 'string' ? text(part) : part)); return Buffer.concat([u32(body.length + 8), text(type), body]) }
// Which bytes changed, as the words found there before.
const same = (before: Buffer, after: Buffer, but: (Buffer | string)[]) => {
  assert.equal(after.length, before.length); const old = Buffer.from(before), now = Buffer.from(after)
  for (const each of but) { const part = typeof each === 'string' ? text(each) : each; for (let at = old.indexOf(part); at >= 0; at = old.indexOf(part, at + 1)) { old.fill(0, at, at + part.length); now.fill(0, at, at + part.length) } }
  assert.ok(old.equals(now), 'nothing else changed')
}

function exif(little = false): { bytes: Buffer; place: Buffer } {
  const out = Buffer.alloc(120), w16 = (value: number, at: number) => little ? out.writeUInt16LE(value, at) : out.writeUInt16BE(value, at), w32 = (value: number, at: number) => little ? out.writeUInt32LE(value, at) : out.writeUInt32BE(value, at)
  out.write(little ? 'II*\0' : 'MM\0*', 0, 'latin1'); w32(8, 4); w16(2, 8); w16(0x0110, 10); w16(2, 12); w32(4, 14); out.write('CAM\0', 18, 'latin1')
  w16(0x8825, 22); w16(4, 24); w32(1, 26); w32(40, 30)
  w16(2, 40); w16(1, 42); w16(2, 44); w32(2, 46); out.write('N\0', 50, 'latin1'); w16(2, 54); w16(5, 56); w32(3, 58); w32(80, 62)
  for (const [index, value] of [37, 1, 34, 1, 5678, 100].entries()) w32(value, 80 + index * 4)
  return { bytes: out, place: Buffer.from(out.subarray(40, 104)) }
}
const words = ['37,34.5N', '126,58.1E', 'SEOUL-X', 'JONGNO-X', '+37.5670', 'HANOK-X']
// Each place whole, its name with it.
const said = [`exif:GPSLatitude="${words[0]}"`, `photoshop:City='${words[2]}'`, `drone-dji:GpsLatitude="${words[4]}"`, `<exif:GPSLongitude>${words[1]}</exif:GPSLongitude>`, `<Iptc4xmpCore:Location>${words[3]}</Iptc4xmpCore:Location>`,
  `<Iptc4xmpExt:LocationName><rdf:Alt><rdf:li xml:lang="x-default">${words[5]}</rdf:li></rdf:Alt></Iptc4xmpExt:LocationName>`]
const xmp = `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF><rdf:Description ${said[0]} ${said[1]} tiff:Model="CAM" ${said[2]}>${said[3]}${said[4]}${said[5]}<dc:title>A CITY WALK</dc:title></rdf:Description></rdf:RDF></x:xmpmeta>`
const silent = (bytes: Buffer) => { for (const word of words) assert.ok(!bytes.includes(word), word); assert.ok(!bytes.includes(exif().place.subarray(40)) && !bytes.includes(exif(true).place.subarray(40)), 'the GPS values') }
const segment = (marker: number, ...parts: (Buffer | string)[]) => { const body = Buffer.concat(parts.map(part => typeof part === 'string' ? text(part) : part)); return Buffer.concat([Buffer.from([0xff, marker]), u16(body.length + 2), body]) }
const iptc = (...sets: [number, string][]) => { const data = Buffer.concat(sets.map(([set, value]) => Buffer.concat([Buffer.from([0x1c, 2, set]), u16(value.length), text(value)]))); return Buffer.concat([text('Photoshop 3.0\0'), text('8BIM'), u16(0x0404), Buffer.from([0, 0]), u32(data.length), data, Buffer.alloc(data.length % 2)]) }
const picture = Buffer.concat([segment(0xda, Buffer.alloc(10, 1)), Buffer.from([0x12, 0xff, 0x00, 0x34, 0xff, 0xd3, 0x56, 0xff, 0xd9])])
const guid = 'A'.repeat(32)
function jpeg(...more: Buffer[]): Buffer {
  // An extended XMP cut in the middle of a place's name, as a phone's long XMP is.
  const long = text(`<x:xmpmeta><rdf:RDF><rdf:Description><exif:GPSLongitude>${words[1]}</exif:GPSLongitude></rdf:Description></rdf:RDF></x:xmpmeta>`), cut = long.indexOf('126,') + 2
  const piece = (from: number, to: number) => segment(0xe1, 'http://ns.adobe.com/xmp/extension/\0', guid, u32(long.length, from), long.subarray(from, to))
  return Buffer.concat([Buffer.from([0xff, 0xd8]), segment(0xe1, 'Exif\0\0', exif().bytes), segment(0xe1, 'http://ns.adobe.com/xap/1.0/\0', xmp.replace('<dc:title>', `<xmpNote:HasExtendedXMP>${guid}</xmpNote:HasExtendedXMP><dc:title>`)), piece(0, cut), piece(cut, long.length),
    segment(0xed, iptc([90, words[2]!], [92, words[3]!], [120, 'A CITY WALK'])), segment(0xe2, 'ICC_PROFILE\0COLOUR'), picture, ...more])
}

test('#622 a JPEG: no place in its EXIF, XMP, its longer XMP or its IPTC, nor in a second picture or a film after it; the rest as it was', () => {
  const second = Buffer.concat([Buffer.from([0xff, 0xd8]), segment(0xe1, 'Exif\0\0', exif(true).bytes), picture])
  const bytes = jpeg(second, film({ tail: true }).bytes), before = Buffer.from(bytes)
  leaveOutPlace(bytes); silent(bytes); assert.ok(!bytes.includes(place))
  assert.ok(!bytes.includes('126,') && !bytes.includes('58.1E'), 'cut between two pieces')
  for (const kept of ['CAM\0', 'tiff:Model="CAM"', 'A CITY WALK', 'ICC_PROFILE', 'PICTURE-SAMPLES']) assert.ok(bytes.includes(kept), kept)
  assert.deepEqual(bytes.subarray(0, 2), before.subarray(0, 2)); assert.equal(bytes.length, before.length)
  // Its longer XMP is named by its MD5, in both places.
  const found = /HasExtendedXMP>([0-9A-F]{32})</.exec(bytes.toString('latin1'))![1]!
  assert.notEqual(found, guid); assert.equal(bytes.toString('latin1').split(found).length, 4)
  const plain = Buffer.concat([Buffer.from([0xff, 0xd8]), segment(0xe1, 'Exif\0\0', exif().bytes), segment(0xed, iptc([90, words[2]!], [120, 'A CITY WALK'])), picture]), old = Buffer.from(plain)
  leaveOutPlace(plain); same(old, plain, [exif().place, words[2]!])
})

const crc = (bytes: Buffer) => { let value = 0xffffffff; for (const byte of bytes) { value ^= byte; for (let bit = 0; bit < 8; bit++) value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1 } return (value ^ 0xffffffff) >>> 0 }
const chunk = (type: string, data: Buffer | string) => { const body = Buffer.concat([text(type), typeof data === 'string' ? text(data) : data]); return Buffer.concat([u32(body.length - 4), body, u32(crc(body))]) }
test('#622 a PNG and a WebP: the same, every piece still adding up', () => {
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', Buffer.alloc(13, 1)), chunk('eXIf', exif().bytes), chunk('iTXt', `XML:com.adobe.xmp\0\0\0\0\0${xmp}`),
    chunk('iTXt', Buffer.concat([text('XML:com.adobe.xmp\0\x01\0\0\0'), deflateSync(text(xmp))])), chunk('zTXt', Buffer.concat([text('Raw profile type exif\0\0'), deflateSync(text('exif 120'))])), chunk('tEXt', 'Title\0A CITY WALK'), chunk('IDAT', 'IMAGE'), chunk('IEND', '')])
  const size = png.length; leaveOutPlace(png); silent(png); assert.equal(png.length, size)
  const types: string[] = []
  for (let at = 8; at < png.length;) { const length = png.readUInt32BE(at), body = png.subarray(at + 4, at + 8 + length); types.push(body.toString('latin1', 0, 4)); assert.equal(png.readUInt32BE(at + 8 + length), crc(body), types.at(-1)); at += 12 + length }
  assert.deepEqual(types, ['IHDR', 'eXIf', 'iTXt', 'frEe', 'frEe', 'tEXt', 'IDAT', 'IEND']); assert.ok(png.includes('A CITY WALK') && png.includes('CAM\0'))
  const riff = (type: string, data: Buffer) => { const length = Buffer.alloc(4); length.writeUInt32LE(data.length); return Buffer.concat([text(type), length, data, Buffer.alloc(data.length % 2)]) }
  const body = Buffer.concat([text('WEBP'), riff('VP8 ', text('IMAGE')), riff('EXIF', Buffer.concat([text('Exif\0\0'), exif().bytes])), riff('EXIF', exif(true).bytes), riff('XMP ', text(xmp))]), webp = riff('RIFF', body), before = Buffer.from(webp)
  leaveOutPlace(webp); silent(webp); same(before, webp, [exif().place, exif(true).place, ...said])
})

test('#622 a TIFF: the IPTC that stands by itself in it', () => {
  const sets = iptc([90, words[2]!], [120, 'A CITY WALK']).subarray(26), head = Buffer.alloc(26); head.write('II*\0', 0, 'latin1'); head.writeUInt32LE(8, 4); head.writeUInt16LE(1, 8)
  head.writeUInt16LE(0x83bb, 10); head.writeUInt16LE(7, 12); head.writeUInt32LE(sets.length, 14); head.writeUInt32LE(26, 18)
  const tiff = Buffer.concat([head, sets]), before = Buffer.from(tiff)
  leaveOutPlace(tiff); same(before, tiff, [words[2]!]); assert.ok(!tiff.includes(words[2]!) && tiff.includes('A CITY WALK'))
})

const place = '+37.5670+126.9780/'
interface Film { bytes: Buffer; samples: Buffer }
function film({ tail = false, extra }: { tail?: boolean; extra?: { handler: string; entry: Buffer; sample: string } } = {}): Film {
  const samples = text('PICTURE-SAMPLES'), timed = text('TIMED-PLACE'), other = text('TIMED-OTHER'), more = text(extra?.sample ?? ''), ftyp = box('ftyp', tail ? 'mp42' : 'qt  ', u32(0), 'qt  '), base = ftyp.length + 8
  const track = (handler: string, at: number, size: number, entry: Buffer, ...notes: Buffer[]) => box('trak', box('tkhd', u32(0, 0x11223344), Buffer.alloc(72, 9)), ...notes,
    box('mdia', box('mdhd', u32(0, 0x11223344), Buffer.alloc(12, 9)), box('hdlr', u32(0), 'mhlr', handler, Buffer.alloc(12)), box('minf', box('stbl', box('stsd', u32(0, 1), entry), box('stsz', u32(0, size, 1)), box('stsc', u32(0, 1, 1, 1, 1)), box('stco', u32(0, 1, at))))))
  const names = ['com.apple.quicktime.location.ISO6709', 'com.apple.quicktime.model'], keys = box('keys', u32(0, 2), ...names.map(name => box('mdta', name)))
  const item = (index: number, value: string) => Buffer.concat([u32(value.length + 24, index), box('data', u32(1, 0), value)])
  const moov = box('moov', box('mvhd', u32(0, 0x11223344), Buffer.alloc(80, 9)), track('vide', base, samples.length, box('avc1', 'X'), box('tref', box('cdsc', u32(2)))),
    track('meta', base + samples.length, timed.length, box('mebx', box('keys', box('keyd', 'mdtacom.apple.quicktime.location.ISO6709')))),
    track('meta', base + samples.length + timed.length, other.length, box('mebx', box('keys', box('keyd', 'mdtacom.apple.quicktime.video-orientation')))),
    ...(extra ? [track(extra.handler, base + samples.length + timed.length + other.length, more.length, extra.entry)] : []),
    box('udta', box('\u00a9xyz', u16(place.length), u16(0x15c7), place), box('loci', u32(0), place), box('\u00a9mod', 'TESTMODEL'), box('meta', u32(0), box('hdlr', u32(0, 0), 'mdir', Buffer.alloc(13)), box('ilst', box('\u00a9nam', box('data', u32(1, 0), 'A CITY WALK'))))),
    box('meta', box('hdlr', u32(0, 0), 'mdta', Buffer.alloc(13)), keys, box('ilst', item(1, place), item(2, 'TESTPHONE'))))
  return { bytes: Buffer.concat([ftyp, box('mdat', samples, timed, other, more), moov, box('uuid', Buffer.from('be7acfcb97a942e89c71999491e3afac', 'hex'), xmp)]), samples }
}

test('#622 a video sent as a file: no place in its notes or beside its picture; its day, its camera, its song and its size stay', () => {
  const { bytes, samples } = film(), before = Buffer.from(bytes)
  leaveOutPlace(bytes); silent(bytes)
  assert.ok(before.includes(place) && !bytes.includes(place) && !bytes.includes('TIMED-PLACE')); assert.equal(bytes.length, before.length)
  for (const kept of ['TIMED-OTHER', 'TESTMODEL', 'TESTPHONE', 'A CITY WALK', 'com.apple.quicktime.video-orientation', 'tiff:Model="CAM"']) assert.ok(bytes.includes(kept), kept)
  assert.equal(bytes.indexOf(samples), before.indexOf(samples)); assert.ok(bytes.includes(u32(0, 0x11223344)), 'its day')
})

// Android's own reader (AOSP MPEG4Extractor, parseQTMetaVal) gives up the whole film over a note called by a number the «keys» do not hold: a film whose
// place was called «free» opened with no track there (measured 12-25 on Android 16, reports/desktop/2026-12-25-keyed-notes). So such a note stays, emptied.
test('#622 an iPhone\'s film sent as a file opens on Android too: its notes keep their numbers and their shape, the place says nothing', () => {
  const kids = (bytes: Buffer, from: number, to: number) => { const list: { type: Buffer; from: number; to: number }[] = []; for (let at = from; at + 8 <= to;) { const size = bytes.readUInt32BE(at); assert.ok(size >= 8 && at + size <= to); list.push({ type: bytes.subarray(at + 4, at + 8), from: at + 8, to: at + size }); at += size } return list }
  const notesOf = (bytes: Buffer) => {
    const one = (of: { type: Buffer; from: number; to: number }[], type: string) => of.find(each => each.type.toString('latin1') === type)!, moov = one(kids(bytes, 0, bytes.length), 'moov'), meta = one(kids(bytes, moov.from, moov.to), 'meta')
    const inside = kids(bytes, meta.from, meta.to), keys = one(inside, 'keys'), list = one(inside, 'ilst'), names = kids(bytes, keys.from + 8, keys.to)
    return kids(bytes, list.from, list.to).map(item => { const number = item.type.readUInt32BE(0); assert.ok(number >= 1 && number <= names.length, `no name for number ${number}`); const data = kids(bytes, item.from, item.to)[0]!; assert.equal(data.type.toString('latin1'), 'data')
      return [bytes.toString('latin1', names[number - 1]!.from, names[number - 1]!.to), bytes.toString('latin1', data.from + 8, data.to)] })
  }
  const { bytes } = film(); assert.equal(notesOf(bytes)[0]![1], place); leaveOutPlace(bytes)
  assert.deepEqual(notesOf(bytes), [['-'.repeat('com.apple.quicktime.location.ISO6709'.length), ' '.repeat(place.length)], ['com.apple.quicktime.model', 'TESTPHONE']])
})

test('#666 a title that says «GPS» keeps the title, the artist and the cover; a comment that says where goes alone', () => {
  const said = (value: string) => box('data', u32(1, 0), value), notes = (...items: Buffer[]) => box('meta', u32(0), box('hdlr', u32(0, 0), 'mdir', Buffer.alloc(13)), box('ilst', ...items))
  const file = (...udta: Buffer[]) => Buffer.concat([box('ftyp', 'M4A ', u32(0), 'M4A '), box('moov', box('mvhd', u32(0, 0x11223344), Buffer.alloc(80, 9)), box('udta', ...udta)), box('mdat', 'SOUND')])
  const bytes = file(notes(box('\u00a9nam', said('GPS and Me')), box('\u00a9ART', said('THE ARTIST')), box('covr', said('COVER GPS')), box('\u00a9cmt', said('GPS (126.9780, 37.5670, 19)'))), box('GoPr', 'GPS5-BINARY'))
  leaveOutPlace(bytes)
  for (const kept of ['GPS and Me', 'THE ARTIST', 'COVER GPS', 'SOUND']) assert.ok(bytes.includes(kept), kept)
  assert.ok(!bytes.includes('126.9780')); assert.ok(!bytes.includes('GPS5-BINARY'), 'a camera\'s own note goes as before')
  const unread = file(box('meta', u32(0), box('hdlr', u32(0, 0), 'mdir', Buffer.alloc(13)), box('XTRA', 'GPS 5'))); leaveOutPlace(unread); assert.ok(!unread.includes('GPS 5'), 'notes that cannot be read go when they say it')
})

test('#622 a drone\'s or an action camera\'s own track of places goes; ordinary subtitles stay', () => {
  const subtitle = box('tx3g', 'X')
  for (const [name, extra] of Object.entries({ 'DJI subtitles': { handler: 'text', entry: subtitle, sample: 'F/2.8, SS 60, GPS (126.9780, 37.5670, 19), H 30.1m' }, 'newer DJI': { handler: 'sbtl', entry: subtitle, sample: '[latitude: 37.567000] [longitude: 126.978000]' },
    GoPro: { handler: 'meta', entry: box('gpmd', 'X'), sample: 'GPS5-BINARY' }, 'a maker\'s own': { handler: 'camm', entry: box('camm', 'X'), sample: '37.567012 126.978034' } })) {
    const { bytes, samples } = film({ extra }); leaveOutPlace(bytes)
    assert.ok(!bytes.includes(extra.sample), name); assert.ok(bytes.includes(samples))
  }
  const words = 'Turn the GPS on. It is 3.5, maybe 4.5 km.', { bytes } = film({ extra: { handler: 'text', entry: subtitle, sample: words } })
  leaveOutPlace(bytes); assert.ok(bytes.includes(words))
  // Sent as a video, only its picture and its sound go.
  leaveOutVideoMetadata(bytes); assert.ok(!bytes.includes(words) && !bytes.includes('TIMED-OTHER') && !bytes.includes('TESTMODEL') && bytes.includes('PICTURE-SAMPLES'))
})

test('#622 a document is not touched by a byte; a broken file goes as it is', () => {
  for (const start of ['%PDF-1.7 ', 'PK\x03\x04', 'GPS 37.567012, 126.978034 ', '\x1aE\xdf\xa3']) { const bytes = Buffer.concat([text(start), jpeg(), text(xmp)]), before = Buffer.from(bytes); leaveOutPlace(bytes); assert.ok(bytes.equals(before), JSON.stringify(start)) }
  const whole = [jpeg(), film().bytes, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('eXIf', exif().bytes)])]
  for (const bytes of whole) for (let end = 0; end < bytes.length; end += 13) { const part = Buffer.from(bytes.subarray(0, end)); leaveOutPlace(part); assert.equal(part.length, end) }
})

test('#622 whatever way it is chosen: the copy sent says no place, what is told of it is of that copy, and the person\'s own file stays', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'morse-622-')), sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
  try {
    for (const [name, source] of [['a.jpg', jpeg()], ['b.mov', film().bytes]] as const) for (const way of ['file', 'media', 'drop', 'paste'] as const) {
      const path = join(folder, name); writeFileSync(path, source)
      const staging = new AttachmentStaging(), draft = way === 'paste' ? staging.receive('chat1', [{ name, bytes: new Uint8Array(source) }], () => true)
        : way === 'drop' ? await staging.drop('chat1', [path], 'file', () => true) : await staging.pick('chat1', way, () => true, async () => [path])
      const { parts } = staging.prepare('me', 'chat1', draft!.id, '', draft!.items.map(item => item.id)), sent = Buffer.from(parts[0]!.bytes)
      silent(sent); assert.ok(!sent.includes(place), `${name} ${way}`); assert.equal(sent.length, source.length); assert.equal(parts[0]!.upload.sha256, sha(sent))
      if (way === 'file') assert.ok(sent.includes(name === 'a.jpg' ? 'CAM\0' : 'TESTPHONE')); assert.equal(sha(readFileSync(path)), sha(source))
    }
  } finally { rmSync(folder, { recursive: true, force: true }) }
  // Forwarded by being uploaded again: a file sent before this one is cleaned on its way.
  assert.match(readFileSync('src/main/media/forward-media.ts', 'utf8'), /const type = forwardMediaFormat\(kind, bytes\)\n\s+leaveOutToSend\(bytes, kind\)/)
})

test('#652 several files chosen at once: each says no place when its turn comes, and what is told of it is of the copy sent', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'morse-652-')), sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
  try {
    const sources = [['a.jpg', jpeg()], ['b.mov', film().bytes], ['c.txt', Buffer.from('+37.5670+126.9780/ a note of mine')]] as const, paths = sources.map(([name, bytes]) => { const path = join(folder, name); writeFileSync(path, bytes); return path })
    for (const way of ['pick', 'drop'] as const) {
      const staging = new AttachmentStaging(), draft = (way === 'pick' ? await staging.pick('chat1', 'file', () => true, async () => paths) : await staging.drop('chat1', paths, 'file', () => true))!
      for (const [index, item] of draft.items.entries()) {
        await staging.load(draft.id, [item.id])
        const { parts } = staging.prepare('me', 'chat1', draft.id, '', [item.id], null, false, `m${index}`), sent = Buffer.from(parts[0]!.bytes), [name, source] = sources[index]!
        assert.equal(sent.length, source.length); assert.equal(parts[0]!.upload.sha256, sha(sent)); assert.equal(parts[0]!.upload.md5, createHash('md5').update(sent).digest('base64')); assert.equal(sha(readFileSync(paths[index]!)), sha(source), 'the person\'s own file')
        if (name === 'c.txt') { assert.ok(sent.equals(source), 'a document is as it was'); continue }
        silent(sent); assert.ok(!sent.includes(place), `${name} ${way}`); assert.ok(sent.includes(name === 'a.jpg' ? 'CAM\0' : 'TESTPHONE'))
      }
    }
  } finally { rmSync(folder, { recursive: true, force: true }) }
})
