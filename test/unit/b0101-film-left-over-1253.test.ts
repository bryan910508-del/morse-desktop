import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { leaveOutPlace, leaveOutVideoMetadata } from '../../src/main/media/capture-metadata'
import { emptyLeftOver } from '../../src/main/media/film-left-over'

// #1253: a dash camera's place and time lie in plain letters between the pictures of its film, where no track points; the cleaner looked at the tracks taken
// out and at the notes, and everything else went out. Measured on 150 films too (12-28; H.264, HEVC, AAC, plain sounds, in fragments): picture and sound the same to the byte.
const u32 = (...values: number[]) => { const out = Buffer.alloc(values.length * 4); values.forEach((value, index) => out.writeUInt32BE(value >>> 0, index * 4)); return out }
const u16 = (...values: number[]) => { const out = Buffer.alloc(values.length * 2); values.forEach((value, index) => out.writeUInt16BE(value, index * 2)); return out }
const box = (type: string, ...parts: (Buffer | string)[]) => { const body = Buffer.concat(parts.map(part => typeof part === 'string' ? Buffer.from(part, 'latin1') : part)); return Buffer.concat([u32(body.length + 8), Buffer.from(type, 'latin1'), body]) }
const place = '$GPRMC,010203,A,1234.5678,N,06543.2100,E', gps = box('free', 'GPS ', place, Buffer.alloc(20)), ftyp = box('ftyp', 'isom', u32(0), 'isom'), base = ftyp.length + 8
const says = (bytes: Buffer): number => bytes.toString('latin1').split(place).length - 1
const trak = (id: number, handler: string, ...table: Buffer[]) => box('trak', box('tkhd', u32(0, 0, 0, id), Buffer.alloc(68)), box('mdia', box('mdhd', Buffer.alloc(24)), box('hdlr', u32(0, 0), handler, Buffer.alloc(12)), box('minf', box('stbl', ...table))))
const movie = (...parts: Buffer[]) => box('moov', box('mvhd', Buffer.alloc(100)), ...parts)
const picture = Buffer.from('PICTURE-SAMPLES'), at = base + picture.length
const pictures = (second = at + gps.length) => trak(1, 'vide', box('stsz', u32(0, picture.length, 2)), box('stsc', u32(0, 1, 1, 1, 1)), box('stco', u32(0, 2, base, second)))
const dashcam = (track = pictures()) => Buffer.concat([ftyp, box('mdat', picture, gps, picture), movie(track, box('gps ', u32(0, 1, at, gps.length), place)), box('skip', place), box('free', place)])
const ways = [['as a video', (bytes: Buffer) => void leaveOutVideoMetadata(bytes)], ['as a file', leaveOutPlace]] as const

test('#1253 what no track points to goes, whichever way the film goes; the pictures stay where they are', () => {
  for (const [way, clean] of ways) {
    const bytes = dashcam(), size = bytes.length; assert.equal(says(bytes), 4)
    clean(bytes)
    assert.equal(says(bytes), 0, way); assert.equal(bytes.length, size)
    assert.ok(bytes.subarray(base, at).equals(picture) && bytes.subarray(at + gps.length, at + gps.length + picture.length).equals(picture), way)
    assert.ok(bytes.includes('gps ') && bytes.includes('skip'), 'the boxes keep their names')
  }
  const tail = Buffer.concat([dashcam(), Buffer.from(`\0\0\0\0SEFH${place}`, 'latin1')]); leaveOutVideoMetadata(tail); assert.equal(says(tail), 0, 'nor what stands after the last box')
})

test('#1253 a film written in fragments: the samples of a track taken out, and what lies between', () => {
  const timed = Buffer.from(place), run = (id: number, offset: number, size: number) => box('traf', box('tfhd', u32(0x20010, id, size)), box('trun', u32(1, 1, offset)))
  const head = movie(trak(1, 'vide', box('stsz', u32(0, 0, 0)), box('stsc', u32(0, 0)), box('stco', u32(0, 0))), trak(2, 'meta', box('stsz', u32(0, 0, 0)), box('stsc', u32(0, 0)), box('stco', u32(0, 0))), box('mvex', box('trex', u32(0, 1, 1, 0, 0, 0)), box('trex', u32(0, 2, 1, 0, 0, 0))))
  const moof = (first: number) => box('moof', box('mfhd', u32(0, 1)), run(1, first, picture.length), run(2, first + picture.length, timed.length)), first = moof(0).length + 8
  const bytes = Buffer.concat([ftyp, head, moof(first), box('mdat', picture, timed, gps)]); assert.equal(says(bytes), 2)
  assert.equal(leaveOutVideoMetadata(bytes), true); assert.equal(says(bytes), 0); assert.ok(bytes.includes(picture))
})

test('#1253 an old MOV that counts its sound by the moment keeps all of it', () => {
  // Two channels of 16 bits, a hundred moments: 400 bytes, told as «100 samples of 1».
  const sound = Buffer.alloc(400, 7), entry = box('sowt', Buffer.alloc(6), u16(1, 0, 0, 0, 0, 2, 16, 0, 0), u32(44100 * 65536))
  const track = (one: number) => trak(2, 'soun', box('stsd', u32(0, 1), entry), box('stsz', u32(0, one, 100)), box('stsc', u32(0, 1, 1, 100, 1)), box('stco', u32(0, 1, base)))
  for (const one of [1, 4]) {
    const bytes = Buffer.concat([ftyp, box('mdat', sound, gps), movie(track(one))])
    assert.equal(emptyLeftOver(bytes), true); assert.equal(says(bytes), 0); assert.ok(bytes.subarray(base, base + 400).equals(sound))
  }
})

test('#1253 a Samsung picture that moves keeps the notes behind its film, however long they are', () => {
  // Its notes begin «00 00 30 0A, how long the name is, the name»: read as a box, one of 12,298 bytes — which there is when more notes follow (Android found it, 12-28).
  const notes = Buffer.concat([Buffer.from([0, 0, 0x30, 0x0a, 16, 0, 0, 0]), Buffer.from('MotionPhoto_Data', 'latin1'), Buffer.alloc(20_000, 5), Buffer.from('SEFHDEPTH-MAPSEFT', 'latin1')])
  const film = Buffer.concat([ftyp, box('mdat', picture, gps, picture), movie(pictures()), box('free', place)])
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xda, 0, 12, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0x12, 0x34, 0xff, 0xd9]), film, notes]), size = jpeg.length
  leaveOutPlace(jpeg)
  assert.ok(jpeg.subarray(size - notes.length).equals(notes), 'the notes'); assert.equal(says(jpeg), 0, 'and what no track points to is gone all the same'); assert.equal(jpeg.length, size)
})

test('#1253 a HEIC that moves: its film ends with its box, and the picture behind that box stays', () => {
  // Read on to the end of the file, the picture's own bytes would be some no track of the film points to (iOS found it in its own, 12-28).
  const film = Buffer.concat([ftyp, box('mdat', picture, gps, picture), movie(pictures())]), still = box('mdat', 'THE-STILL-PICTURE', Buffer.alloc(3000, 9))
  const heic = Buffer.concat([box('ftyp', 'heic', u32(0), 'mif1heic'), box('meta', u32(0), box('hdlr', u32(0, 0), 'pict', Buffer.alloc(12)), box('iloc', u32(0, 0))), box('mpvd', film), still]), size = heic.length
  leaveOutPlace(heic)
  assert.ok(heic.subarray(size - still.length).equals(still), 'the picture'); assert.equal(says(heic), 0, 'and the film is emptied of what no track points to'); assert.equal(heic.length, size)
})

test('#1253 where the samples cannot be counted to the end, the pictures are not touched and it is said', () => {
  const strange = trak(2, 'soun', box('stsd', u32(0, 1), box('QDM2', Buffer.alloc(28))), box('stsz', u32(0, 1, 9)), box('stsc', u32(0, 1, 1, 9, 1)), box('stco', u32(0, 1, base)))
  for (const [why, bytes] of [['a place outside', dashcam(pictures(9_999_999))], ['a sound not known', Buffer.concat([ftyp, box('mdat', picture, gps, picture), movie(pictures(), strange)])], ['two indexes', Buffer.concat([dashcam(), movie(pictures())])]] as const) {
    const media = bytes.subarray(base, at + gps.length + picture.length), was = Buffer.from(media)
    assert.equal(leaveOutVideoMetadata(bytes), false, why); assert.ok(media.equals(was), why)
  }
  // Cut anywhere: nothing thrown.
  const whole = dashcam(); for (let end = 0; end < whole.length; end += 3) { const cut = Buffer.from(whole.subarray(0, end)); leaveOutVideoMetadata(cut); leaveOutPlace(cut) }
})

test('#1253 a channel post that cannot be told apart is made anew', async () => {
  const { ChannelPostVideoInputs } = await import('../../src/main/platform/channel-post-video-inputs'), sizes = await import('../../src/main/media/post-video-size')
  const text = ChannelPostVideoInputs.prototype.original.toString(); assert.match(text, /leaveOutVideoMetadata\)?\(bytes\)\) ?\{[^}]*return null/); assert.ok(sizes)
  const dir = mkdtempSync(join(tmpdir(), 'left-over-')); try { const path = join(dir, 'a.mp4'); writeFileSync(path, dashcam()); const inputs = new ChannelPostVideoInputs(), owner = { key: 'k', validate() {} }; const picked = await inputs.add(owner, path); assert.equal(await inputs.original(owner, picked.id), null); inputs.releaseAll() } finally { rmSync(dir, { recursive: true, force: true }) }
})
