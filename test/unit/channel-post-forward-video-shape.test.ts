import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import { channelPostCopies } from '../../src/main/accounts/forward-media-share'
import { executeShareText } from '../../src/main/storage/forward-table'
import { messageMediaMetadata } from '../../src/main/media/message-media-metadata'
import * as kinds from '../../src/shared/message-kinds'
import type { FirestoreDocument } from '../../src/main/network/firestore-values'
import type { MediaSendWire } from '../../src/shared/model'

// Review 11-24 19:4x (contracts/B585-channel-forward.md §3 video line, corrected; 덧 2 · 3 from Android 6b67a6ae): a channel
// post's video copy carries no thumbnailUrl — its placeholder is thumbData only, the post's thumbDataBase64 (B561), none when
// the post has none — as (A) «정함 4» puts no other room's preview address on a copy and Android's wire takes thumbnailUrl
// only as __blind__. fileSize from resourceSizes where the wire has the field (Desktop does). Its width and height only when
// the post's values are 2–1280; no length ever. A photo with no size makes the whole post the card (덧 2). And the receiving
// side draws a video with no length and no thumbnail address: the tile names its kind, as Android hides the length.
const bucket = 'talky-a38c3.firebasestorage.app'
const gs = (path: string) => `gs://${bucket}/${path}`
const copy = (name: string, root = 'chat_media') => gs(`${root}/chpost_ch1/g17_${name}`)
const str = (value: string) => ({ stringValue: value }), int = (value: number) => ({ integerValue: String(value) })
const list = (values: unknown[]) => ({ arrayValue: { values } })
const blur = '/9j/4AAQSkZJRgABAQAAAQABAAD'
const videoPost = (width: number, height: number, extra: Record<string, unknown> = {}) => ({ name: 'p', fields: {
  mediaKeys: list([str(gs('channel_videos/ch1/v.mp4'))]), mediaTypes: list([str('video')]), thumbnailKeys: list([str(gs('channel_video_thumbs/ch1/v.jpg'))]),
  thumbDataBase64: list([str(blur)]), mediaWidthsPx: list([int(width)]), mediaHeightsPx: list([int(height)]), ...extra } }) as unknown as FirestoreDocument
const video = { sourceURLs: [gs('channel_videos/ch1/v.mp4')], resourceURLs: [copy('v.mp4', 'chat_videos')], resourceSizes: [3000] }

test('a video copy: no thumbnailUrl, its thumbnail\'s copy not needed; fileSize; no length', () => {
  assert.deepEqual(channelPostCopies(videoPost(1280, 720), 'ch1', video, ''), [
    { kind: 'video', urls: [copy('v.mp4', 'chat_videos')], caption: '', fileSize: 3000, metadata: { videoWidthPx: 1280, videoHeightPx: 720, thumbData: blur } }])
  const none = channelPostCopies(videoPost(1280, 720, { thumbDataBase64: list([str('')]) }), 'ch1', video, '')
  assert.deepEqual(none![0]!.metadata, { videoWidthPx: 1280, videoHeightPx: 720 }, 'no placeholder in the post: none')
})

test('a video\'s size only when the post says 2–1280 on each side', () => {
  for (const [width, height, sized] of [[1280, 720, true], [2, 2, true], [1920, 1080, false], [1, 400, false], [720, 1281, false]] as const) {
    const metadata = channelPostCopies(videoPost(width, height), 'ch1', video, '')![0]!.metadata
    assert.equal('videoWidthPx' in metadata, sized, `${width}×${height}`)
    assert.equal('videoDuration' in metadata, false)
  }
})

test('a photo with no size makes the whole post the card', () => {
  const post = { name: 'p', fields: {
    mediaKeys: list([str(gs('channel_posts/ch1/a.jpg')), str(gs('channel_posts/ch1/b.jpg'))]), mediaTypes: list([str('image'), str('image')]),
    mediaWidthsPx: list([int(800), int(0)]), mediaHeightsPx: list([int(600), int(0)]) } } as unknown as FirestoreDocument
  const photos = { sourceURLs: [gs('channel_posts/ch1/a.jpg'), gs('channel_posts/ch1/b.jpg')], resourceURLs: [copy('a.jpg'), copy('b.jpg')], resourceSizes: [1, 2] }
  assert.equal(channelPostCopies(post, 'ch1', photos, ''), null)
})

function db(): Database.Database {
  const value = new Database(':memory:')
  value.exec(`CREATE TABLE forward_receipts (operation_id TEXT PRIMARY KEY, request_digest TEXT NOT NULL, content_digest TEXT NOT NULL);
    CREATE TABLE forward_jobs (operation_id TEXT PRIMARY KEY, content TEXT NOT NULL, targets TEXT NOT NULL, next INTEGER NOT NULL DEFAULT 0, created_at REAL NOT NULL);
    CREATE TABLE intents (sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, chat_id TEXT NOT NULL, wire TEXT, digest TEXT NOT NULL, created_at REAL NOT NULL,
      state TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', upload TEXT, source BLOB, source_digest TEXT, upload_request_digest TEXT, forward_operation_id TEXT);`)
  return value
}
const card = '📢 [채널] 채널을 공유했어요\nhttps://talky-a38c3.web.app/channel/ch1/post/p1'
const enqueue = (value: Database.Database, copies: unknown[]) => executeShareText(value, 'me', { kind: 'enqueue-share-text', request: { id: 'op1', targets: [{ chatId: 'c1', messageId: 'm1' }] },
  text: card, channelCopies: { source: { channelId: 'ch1', postId: 'p1' }, copies: { c1: copies } } } as never)

test('the queue writes a video copy with no thumbnailUrl, its size where given, and refuses one that names a thumbnail', () => {
  const value = db()
  enqueue(value, [{ kind: 'video', urls: [copy('v.mp4', 'chat_videos')], caption: '', metadata: { thumbData: blur } }])
  const wire = JSON.parse((value.prepare('SELECT wire FROM intents').get() as { wire: string }).wire) as MediaSendWire
  assert.equal('thumbnailUrl' in wire, false)
  assert.equal('fileSize' in wire, false, 'size is optional')
  assert.throws(() => enqueue(db(), [{ kind: 'video', urls: [copy('v.mp4', 'chat_videos')], caption: '', thumbnailUrl: copy('v.jpg'), metadata: {} }]))
  assert.match(readFileSync('src/shared/model.ts', 'utf8'), /\n  thumbnailUrl\?: '__blind__'\n/, 'the wire\'s thumbnailUrl stays the blind mark only')
})

test('received: a video with no length and no thumbnail address reads, and its tile names its kind instead of a length', () => {
  const doc = { name: 'm', fields: { thumbData: str(blur) } } as unknown as FirestoreDocument
  assert.deepEqual(messageMediaMetadata(doc, 'video', 1, false), { thumbData: blur })
  const label = (kinds as Record<string, unknown>).mediaTileLabel as ((part: { kind: string; blind?: boolean }, seconds: number | undefined, circular: boolean, length: (seconds: number) => string) => string) | undefined
  assert.equal(typeof label, 'function', 'mediaTileLabel')
  const length = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
  assert.equal(label!({ kind: 'video' }, undefined, false, length), kinds.messageKindLabel('video'))
  assert.equal(label!({ kind: 'video' }, 72, false, length), '1:12')
  assert.match(readFileSync('src/renderer/src/history/message.tsx', 'utf8'), /label=\{mediaTileLabel\(part, metadata\?\.videoDuration, Boolean\(message\.circular\), formatDuration\)\}/)
})
