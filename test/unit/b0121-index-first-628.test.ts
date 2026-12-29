import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { indexFirst } from '../../src/main/media/index-first'
import { ChannelPostVideoInputs } from '../../src/main/platform/channel-post-video-inputs'

// #628 (review 12-23): a post's video that goes as it was picked kept its index at the end, where a phone writes it, so nothing was
// shown before the end of the file had been read. The index goes first; every piece of the pictures is found where it now is.
const u32 = (...values: number[]) => { const out = Buffer.alloc(values.length * 4); values.forEach((value, index) => out.writeUInt32BE(value >>> 0, index * 4)); return out }
const u64 = (...values: number[]) => { const out = Buffer.alloc(values.length * 8); values.forEach((value, index) => out.writeBigUInt64BE(BigInt(value), index * 8)); return out }
const box = (type: string, ...parts: (Buffer | string)[]) => { const body = Buffer.concat(parts.map(part => typeof part === 'string' ? Buffer.from(part, 'latin1') : part)); return Buffer.concat([u32(body.length + 8), Buffer.from(type, 'latin1'), body]) }
const wideBox = (type: string, body: Buffer) => Buffer.concat([u32(1), Buffer.from(type, 'latin1'), u64(body.length + 16), body])
const pieces = ['PICTURE-ONE.', 'SOUND-ONE...', 'PICTURE-TWO.', 'SOUND-TWO...']
const ftyp = box('ftyp', 'mp42', u32(0), 'mp42')
const track = (kind: string, table: Buffer) => box('trak', box('tkhd', Buffer.alloc(84)), box('mdia', box('hdlr', u32(0, 0), kind, Buffer.alloc(13)), box('minf', box('stbl', table))))
const stco = (at: number[]) => box('stco', u32(0, at.length, ...at)), co64 = (at: number[]) => box('co64', u32(0, at.length), u64(...at))
function clip({ wide = false, tail = Buffer.alloc(0), extra = Buffer.alloc(0), first = false } = {}): Buffer {
  const body = Buffer.from(pieces.join(''), 'latin1'), data = wide ? wideBox('mdat', body) : box('mdat', body), free = box('free', Buffer.alloc(12))
  const index = (start: number): Buffer => { const at = start + free.length + data.length - body.length; return box('moov', box('mvhd', Buffer.alloc(100)), track('vide', stco([at, at + 24])), track('soun', co64([at + 12, at + 36])), extra) }
  const moov = index(ftyp.length + (first ? index(0).length : 0))
  return first ? Buffer.concat([ftyp, moov, free, data, tail]) : Buffer.concat([ftyp, free, data, moov, tail])
}
// What the index says is at each of its places, picture track then sound track.
function read(file: Buffer): string[] {
  const found: string[] = []
  for (const [type, width] of [['stco', 4], ['co64', 8]] as const) {
    const at = file.indexOf(type) + 4
    for (let each = 0; each < file.readUInt32BE(at + 4); each++) { const place = width === 4 ? file.readUInt32BE(at + 8 + each * 4) : Number(file.readBigUInt64BE(at + 8 + each * 8)); found.push(file.toString('latin1', place, place + 12)) }
  }
  return found
}
const inOrder = [pieces[0], pieces[2], pieces[1], pieces[3]]

test('#628 the index goes before the pictures, and every piece is found where it now is', () => {
  for (const [name, source] of [['a phone\'s', clip()], ['a large one\'s wide box', clip({ wide: true })], ['something after the index', clip({ tail: box('free', 'TAIL') })]] as const) {
    assert.deepEqual(read(source), inOrder, 'the clip of this test'); assert.ok(source.indexOf('moov') > source.indexOf('mdat'))
    const kept = Buffer.from(source), made = indexFirst(source)
    assert.ok(made.indexOf('moov') < made.indexOf('mdat'), name); assert.equal(made.length, source.length); assert.deepEqual(read(made), inOrder, name)
    assert.deepEqual(source, kept, 'what was read is not written to')
    assert.equal(indexFirst(made), made, 'once is enough')
  }
})

test('#628 what needs nothing, or is not understood, goes as it was', () => {
  const last = clip({ tail: box('free', 'TAIL') }); last.writeUInt32BE(0, last.length - 12)
  const outside = clip(); outside.writeUInt32BE(3, outside.indexOf('stco') + 12)
  const long = clip(); long.writeUInt32BE(5000, long.indexOf('stco') + 8)
  for (const [name, file] of [['first already', clip({ first: true })], ['fragments', clip({ tail: box('moof', '') })], ['two', Buffer.concat([clip(), box('moov', '')])], ['protected', clip({ extra: box('trak', box('mdia', box('minf', box('stbl', box('saio', u32(0, 1, 9)))))) })],
    ['no pictures', Buffer.concat([ftyp, box('moov', '')])], ['a last box without a length', last], ['a place outside', outside], ['more places than there are', long], ['cut', clip().subarray(0, 90)], ['nothing', Buffer.alloc(0)]] as const) assert.equal(indexFirst(file), file, name)
})

test('#628 a post\'s video as it was picked carries its index first; the person\'s file is only read', async () => {
  // A clip every phone plays, as the #612 test makes it, with places for its pictures.
  const picture = box('avc1', Buffer.alloc(24), Buffer.from([4, 56, 7, 128]), Buffer.alloc(50), box('avcC', Buffer.from([1, 100, 0, 40, 0xff, 0xe0, 0])))
  const data = box('mdat', pieces.join('')), at = ftyp.length + 8
  const moov = box('moov', box('mvhd', u32(0, 0, 0, 1000, 11000), Buffer.alloc(80)), box('trak', box('tkhd', u32(3, 0, 0, 1, 0, 0, 0, 0, 0, 0), u32(0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000), u32(1080 * 65536, 1920 * 65536)),
    box('mdia', box('mdhd', u32(0, 0, 0, 1000, 11000, 0)), box('hdlr', u32(0, 0), 'vide', Buffer.alloc(13)), box('minf', box('stbl', box('stsd', u32(0, 1), picture), box('stsz', u32(0, 12, 2)), box('stsc', u32(0, 1, 1, 1, 1)), stco([at, at + 24]))))))
  const source = Buffer.concat([ftyp, data, moov]), folder = mkdtempSync(join(tmpdir(), 'morse-628-')), path = join(folder, 'v.mp4'), inputs = new ChannelPostVideoInputs(), owner = { key: 'a', validate: () => {} }
  try {
    writeFileSync(path, source)
    const made = Buffer.from((await inputs.original(owner, (await inputs.add(owner, path)).id))!.video)
    assert.ok(made.indexOf('moov') < made.indexOf('mdat')); const table = made.indexOf('stco') + 12
    assert.deepEqual([0, 4].map(each => { const place = made.readUInt32BE(table + each); return made.toString('latin1', place, place + 12) }), [pieces[0], pieces[2]])
    assert.deepEqual(readFileSync(path), source)
  } finally { inputs.releaseAll(); rmSync(folder, { recursive: true, force: true }) }
})
