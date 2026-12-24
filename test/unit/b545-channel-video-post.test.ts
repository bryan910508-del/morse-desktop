import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import { channelPostUploadPath, maxPostVideoBytes, postMediaBytes, postPhotoList, postUploads } from '../../src/shared/channel-post-photo'
import { postCreationContext, writeChannelPostCreation } from '../../src/main/network/channel-post-creation-write'
import { documents, type FirestoreDocument, type WireObject } from '../../src/main/network/firestore-values'
import { postCreationRequest } from '../../src/shared/channel-post-creation'
import { executePostCreation, executePostPhotos } from '../../src/main/storage/channel-post-creation-table'
import { storageBucket } from '../../src/main/media/media-document'

// #545 (the user 12-22 «좋다» to the mock, review 21:3x «1-21 에 넣음»; iOS MorseChannelOutbox.swift:36-128, storage.rules
// 280-292): a channel post takes photos and videos together, in the order picked. A video is one entry of the post —
// mediaTypes 'video', its file at channel_videos/{channel}/{id}.mp4, its picture at channel_video_thumbs/{channel}/{id}.jpg
// (thumbnailKeys and previewKeys; '' for a photo), its size and blur as a photo's — kept on this device as two uploads,
// the MP4 and the picture, each under the post's upload grant. Desktop sends 720p (long side ≤ 1280), ≤ 60 s, < 50 MiB.
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const md5 = (bytes: Uint8Array) => createHash('md5').update(bytes).digest('base64')
// The smallest JPEG the photo check takes (SOI, SOF0 of w×h, SOS, a byte of data, EOI) and an MP4 that starts with its ftyp box.
function jpeg(width: number, height: number): Uint8Array {
  return Uint8Array.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, height >> 8, height & 255, width >> 8, width & 255, 0x03, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1,
    0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0x12, 0xff, 0xd9])
}
const mp4 = (size = 4096) => { const bytes = new Uint8Array(size); bytes.set([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]); return bytes }
const info = (bytes: Uint8Array, over: Record<string, unknown> = {}) => ({ id: randomUUID(), sha256: sha(bytes), md5: md5(bytes), size: bytes.byteLength, ...over })

test('#545 a post entry may be a video: its MP4 within the rules, up to 1920 px (#612), a minute, and its picture', () => {
  const poster = jpeg(720, 1280), video = mp4()
  const [entry] = postPhotoList([info(video, { kind: 'video', width: 720, height: 1280, duration: 59.9, poster: info(poster, { width: 576, height: 1024 }) })])
  assert.equal(entry!.kind, 'video'); assert.equal(entry!.duration, 59.9); assert.equal(entry!.poster!.width, 576)
  const good = () => info(video, { kind: 'video', width: 720, height: 1280, duration: 30, poster: info(poster, { width: 576, height: 1024 }) })
  for (const bad of [{ poster: undefined }, { duration: 61 }, { duration: 0 }, { width: 1921, height: 720 }, { size: maxPostVideoBytes + 1 }, { kind: 'audio' }, { poster: { id: 'x' } }])
    assert.throws(() => postPhotoList([{ ...good(), ...bad }]), JSON.stringify(bad))
  assert.equal(maxPostVideoBytes, 50 * 1024 * 1024 - 1, 'storage.rules isValidVideo: size < 50 MiB')
})

test('#545 the uploads of a post, in its order: a photo, a video and the video\'s picture; each to its own place', () => {
  const photo = info(jpeg(1024, 768)), poster = info(jpeg(576, 1024), { width: 576, height: 1024 })
  const video = info(mp4(), { kind: 'video', width: 720, height: 1280, duration: 12, poster })
  const uploads = postUploads(postPhotoList([photo, video]))
  assert.deepEqual(uploads.map(upload => [upload.id, upload.kind]), [[photo.id, 'image'], [video.id, 'video'], [poster.id, 'poster']])
  assert.deepEqual(uploads.map(upload => [channelPostUploadPath('ch1', upload), upload.contentType]), [
    [`channel_posts/ch1/${photo.id}.jpg`, 'image/jpeg'], [`channel_videos/ch1/${video.id}.mp4`, 'video/mp4'], [`channel_video_thumbs/ch1/${poster.id}.jpg`, 'image/jpeg']])
  assert.ok(postMediaBytes(mp4(), 'video')); assert.throws(() => postMediaBytes(jpeg(10, 10), 'video')); assert.throws(() => postMediaBytes(mp4(), 'image'))
})

const uid = 'owner1', channelId = 'ch1', stamp = { seconds: '1790121600', nanos: 0 }
const channel = { name: `${documents}/channels/${channelId}`, updateTime: stamp, createTime: stamp,
  fields: { name: { stringValue: '채널' }, ownerId: { stringValue: uid }, isPublic: { booleanValue: true } } } as unknown as FirestoreDocument
const request = (photos: unknown[], id = randomUUID(), draftRevision = randomUUID()) => postCreationRequest({ channelId, text: '글', visibility: 'public', id, draftRevision, photos, ...postCreationContext(uid, channelId, { channel, admin: undefined }) })
const strings = (field: WireObject | undefined) => ((field?.arrayValue as { values?: { stringValue?: string }[] } | undefined)?.values ?? []).map(value => value.stringValue)
const numbers = (field: WireObject | undefined) => ((field?.arrayValue as { values?: { integerValue?: string }[] } | undefined)?.values ?? []).map(value => Number(value.integerValue))

test('#545 the post writes the video in its place: its kind, its file, its picture, its size — as iOS writes it', async () => {
  const photo = info(jpeg(1024, 768), { width: 1024, height: 768 }), poster = info(jpeg(576, 1024), { width: 576, height: 1024 })
  const video = info(mp4(), { kind: 'video', width: 720, height: 1280, duration: 12, blur: 'QUJD', poster })
  let fields: Record<string, WireObject> = {}
  const client = { commit: (body: WireObject, _m: unknown, _o: unknown, callback: (error: null, response: WireObject) => void) => {
    fields = ((body.writes as WireObject[])[0]!.update as WireObject).fields as Record<string, WireObject>
    callback(null, { commitTime: stamp, writeResults: [{ updateTime: stamp, transformResults: [{ timestampValue: stamp }] }] }); return { cancel: () => {} }
  } }
  await writeChannelPostCreation(client as never, {} as never, uid, request([photo, video]), { channel, admin: undefined }, new AbortController().signal)
  const gs = (path: string) => `gs://${storageBucket}/${path}`
  assert.deepEqual(strings(fields.mediaKeys), [gs(`channel_posts/ch1/${photo.id}.jpg`), gs(`channel_videos/ch1/${video.id}.mp4`)])
  assert.deepEqual(strings(fields.mediaTypes), ['image', 'video'])
  assert.deepEqual(strings(fields.thumbnailKeys), ['', gs(`channel_video_thumbs/ch1/${poster.id}.jpg`)])
  assert.deepEqual(strings(fields.previewKeys), ['', gs(`channel_video_thumbs/ch1/${poster.id}.jpg`)])
  assert.deepEqual(strings(fields.thumbDataBase64), ['', 'QUJD'])
  assert.deepEqual(numbers(fields.mediaWidthsPx), [1024, 720])
  assert.deepEqual(numbers(fields.mediaHeightsPx), [768, 1280])
})

test('#545 a photo-only post writes no picture keys, as before', async () => {
  let fields: Record<string, WireObject> = {}
  const client = { commit: (body: WireObject, _m: unknown, _o: unknown, callback: (error: null, response: WireObject) => void) => {
    fields = ((body.writes as WireObject[])[0]!.update as WireObject).fields as Record<string, WireObject>
    callback(null, { commitTime: stamp, writeResults: [{ updateTime: stamp, transformResults: [{ timestampValue: stamp }] }] }); return { cancel: () => {} }
  } }
  await writeChannelPostCreation(client as never, {} as never, uid, request([info(jpeg(10, 10))]), { channel, admin: undefined }, new AbortController().signal)
  assert.equal(fields.thumbnailKeys, undefined); assert.equal(fields.previewKeys, undefined)
})

test('#545 the device keeps the MP4 and its picture with the post, each an upload of its own in order', () => {
  const worker = readFileSync('src/main/storage/delivery-worker.ts', 'utf8')
  const tables = [...worker.matchAll(/CREATE TABLE IF NOT EXISTS (channel_post_creations|channel_post_photos|channel_post_drafts) \([^;]*;/g)].map(match => match[0])
  const db = new Database(':memory:'); for (const table of tables) db.exec(table)
  const draftRevision = randomUUID(), id = randomUUID()
  db.prepare('INSERT INTO channel_post_drafts(channel_id,text,visibility,revision) VALUES(?,?,?,?)').run(channelId, '글', 'public', draftRevision)
  const photoBytes = jpeg(1024, 768), videoBytes = mp4(), posterBytes = jpeg(576, 1024)
  const poster = info(posterBytes, { width: 576, height: 1024 }), video = info(videoBytes, { kind: 'video', width: 720, height: 1280, duration: 12, poster }), photo = info(photoBytes)
  executePostCreation(db, { kind: 'post-creation-prepare', request: request([photo, video], id, draftRevision), photos: [photoBytes, videoBytes, posterBytes] }, uid)
  const records = executePostPhotos(db, { kind: 'post-photo-read', id })
  assert.deepEqual(records.map(record => [record.id, record.kind, record.bytes.byteLength]), [[photo.id, 'image', photoBytes.byteLength], [video.id, 'video', videoBytes.byteLength], [poster.id, 'poster', posterBytes.byteLength]])
  // The wrong bytes in a place are refused: a picture where the MP4 belongs.
  const other = randomUUID(), db2 = new Database(':memory:'); for (const table of tables) db2.exec(table)
  db2.prepare('INSERT INTO channel_post_drafts(channel_id,text,visibility,revision) VALUES(?,?,?,?)').run(channelId, '글', 'public', draftRevision)
  assert.throws(() => executePostCreation(db2, { kind: 'post-creation-prepare', request: request([photo, video], other, draftRevision), photos: [photoBytes, posterBytes, posterBytes] }, uid))
})

test('#545 each upload goes to its place with its type; the creation uploads them all before the post is written', () => {
  const api = readFileSync('src/main/network/channel-post-photo-upload-api.ts', 'utf8')
  assert.match(api, /const path = channelPostUploadPath\(target\.channelId, photo\), size = photo\.bytes\.byteLength, type = photo\.contentType/)
  assert.match(api, /'X-Goog-Upload-Header-Content-Type': type/)
  assert.match(api, /stored\.contentType !== type/)
  const creation = readFileSync('src/main/accounts/channel-post-creation.ts', 'utf8')
  assert.match(creation, /const uploads = postUploads\(pending\.photos\)/)
  assert.match(creation, /const upload = uploads\[index\]\n\s+if \(!upload \|\| upload\.id !== photo\.id \|\| upload\.kind !== photo\.kind\)/)
})

// Review 12-22 23:5x ②: a state write (an upload's session, then «uploaded») read every upload's bytes back, hashed and
// copied them — 50 MB a video, twice an upload, on the worker chat sends go through — for a caller that drops the answer.
// It now writes and answers nothing; the bytes are read and checked once, when the uploads begin (post-photo-read).
test('#545 a post upload\'s state is written without reading the uploads back', () => {
  const worker = readFileSync('src/main/storage/delivery-worker.ts', 'utf8')
  const tables = [...worker.matchAll(/CREATE TABLE IF NOT EXISTS (channel_post_creations|channel_post_photos|channel_post_drafts) \([^;]*;/g)].map(match => match[0])
  const db = new Database(':memory:'); for (const table of tables) db.exec(table)
  const draftRevision = randomUUID(), id = randomUUID()
  db.prepare('INSERT INTO channel_post_drafts(channel_id,text,visibility,revision) VALUES(?,?,?,?)').run(channelId, '글', 'public', draftRevision)
  const photoBytes = jpeg(1024, 768), videoBytes = mp4(), posterBytes = jpeg(576, 1024)
  const poster = info(posterBytes, { width: 576, height: 1024 }), video = info(videoBytes, { kind: 'video', width: 720, height: 1280, duration: 12, poster }), photo = info(photoBytes)
  executePostCreation(db, { kind: 'post-creation-prepare', request: request([photo, video], id, draftRevision), photos: [photoBytes, videoBytes, posterBytes] }, uid)
  // The photo's stored bytes are spoiled: a write that read them back would refuse.
  db.prepare('UPDATE channel_post_photos SET source=? WHERE photo_id=?').run(Buffer.from([0]), photo.id)
  assert.equal(executePostPhotos(db, { kind: 'post-photo-state', id, photoId: video.id, uploaded: true }), null)
  assert.equal((db.prepare('SELECT uploaded FROM channel_post_photos WHERE photo_id=?').get(video.id) as { uploaded: number }).uploaded, 1)
  assert.throws(() => executePostPhotos(db, { kind: 'post-photo-read', id }), 'the read still checks every upload')
})
