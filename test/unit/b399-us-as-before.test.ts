import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import './no-line'
import { mediaResources } from '../../src/main/media/media-document'
import { channelPostCardPath, channelPostMedia } from '../../src/main/media/channel-post-media-document'
import { ownStoryMediaPath } from '../../src/main/media/own-story-photo-document'
import { channelStoryObject } from '../../src/main/network/channel-story-media'
import { ChatMediaGrants, signedReadValid } from '../../src/main/media/chat-media-grant'
import { MediaCache } from '../../src/main/accounts/media-cache'
import { objectKey } from '../../src/main/media/shared-downloads'
import { downloadMedia, storageRange } from '../../src/main/media/download-media'
import { grantedRange } from '../../src/main/network/granted-range'
import { readGrantedStorageObject } from '../../src/main/network/granted-storage-read'
import { sharedObjectAddress, sharedTargets, channelPostCopyable } from '../../src/main/accounts/forward-media-share'
import { pickPhotoSize, photoSizePath } from '../../src/shared/photo-sizes'

// #399 (contracts/399-two-buckets.md §3 · §13-3): a second bucket is read beside the first. Written before it: what an address of
// the first bucket gives today — the paths, the requests, the cache keys — as literal values, so that nothing already kept is
// fetched again and nothing already read stops being read.
const us = 'talky-a38c3.firebasestorage.app', web = (path: string, bucket = us): string => `https://firebasestorage.googleapis.com/v0/b/${bucket}/o/${encodeURIComponent(path)}?alt=media&token=t`, gs = (path: string, bucket = us): string => `gs://${bucket}/${path}`
const text = (value: string) => ({ stringValue: value }), list = (...values: string[]) => ({ arrayValue: { values: values.map(text) } })
const message = (fields: Record<string, unknown>) => ({ name: 'projects/p/databases/(default)/documents/chats/room/messages/m1', fields }) as never
const sha = (value: string): string => createHash('sha256').update(value).digest('hex')

test('#399 US-1: a chat\'s, an inquiry\'s, a sticker\'s and a shared object\'s place from the three forms of address', () => {
  const path = (raw: string, kind = 'image', scope: 'chat' | 'inquiry' = 'chat') => mediaResources(message({ mediaUrl: text(raw) }), 'room', kind, false, scope)[0]!
  for (const form of [web, gs]) {
    assert.equal(path(form('chat_media/room/a b.jpg')).path, 'chat_media/room/a b.jpg')
    assert.equal(path(form('chat_videos/room/v.mp4'), 'video').path, 'chat_videos/room/v.mp4'); assert.equal(path(form('chat_videos/room/v.mp4'), 'video').streamable, true)
    assert.equal(path(form('chat_files/room/f.pdf'), 'file').path, 'chat_files/room/f.pdf')
    assert.equal(path(form('inquiry_media/room/i.jpg'), 'image', 'inquiry').path, 'inquiry_media/room/i.jpg')
    const sticker = `sticker_files/${'a'.repeat(64)}.png`; assert.equal(path(form(sticker), 'sticker').path, sticker)
    for (const bad of ['chat_media/room/../x.jpg', 'chat_media/other/a/b.jpg', 'chat_media/room/a.e2e', 'profile_photos/room/a.jpg']) assert.equal(path(form(bad)).path, null, bad)
  }
  assert.equal(path(web('chat_media/room/a.jpg').replace('googleapis.com/', 'googleapis.com:443/')).path, 'chat_media/room/a.jpg')
  assert.deepEqual([path(gs('chat_media/other/a.jpg')).path, path(gs('chat_media/other/a.jpg')).shared], ['chat_media/other/a.jpg', { chatId: 'room', messageId: 'm1' }])
  assert.equal(path(web('chat_media/other/a.jpg')).path, null, 'a token address of another room')
  const album = mediaResources(message({ mediaKeys: list(web('chat_media/room/1.jpg'), 'x', gs('chat_media/room/3.jpg')) }), 'room', 'image', false)
  assert.deepEqual(album.map(item => item.path), ['chat_media/room/1.jpg', null, 'chat_media/room/3.jpg'])
  for (const other of [`${us}2`, `${us}.evil.example`, us.toUpperCase(), 'talky-a38c3.appspot.com']) { assert.equal(path(web('chat_media/room/a.jpg', other)).path, null, other); assert.equal(path(gs('chat_media/room/a.jpg', other)).path, null, other) }
})

test('#399 US-2: a channel post\'s and a story\'s', () => {
  for (const form of [web, gs]) {
    assert.equal(channelPostCardPath(form('channel_posts/ch/a.jpg'), 'ch'), 'channel_posts/ch/a.jpg'); assert.equal(channelPostCardPath(form('channel_video_thumbs/ch/a.jpg'), 'ch'), 'channel_video_thumbs/ch/a.jpg')
    assert.equal(channelPostCardPath(form('channel_posts/other/a.jpg'), 'ch'), null)
    const post = channelPostMedia(message({ mediaKeys: list(form('channel_videos/ch/v.mp4')), mediaTypes: list('video'), thumbnailKeys: list(form('channel_video_thumbs/ch/v.jpg')) }), 'ch').items[0]!
    assert.deepEqual([post.path, post.videoPath], ['channel_video_thumbs/ch/v.jpg', 'channel_videos/ch/v.mp4'])
    assert.equal(ownStoryMediaPath(form('stories/user/me/s.jpg'), 'me'), 'stories/user/me/s.jpg'); assert.throws(() => ownStoryMediaPath(form('stories/user/you/s.jpg'), 'me'))
    assert.equal(channelPostCopyable(message({ mediaKeys: list(form('channel_videos/ch/v.mp4')), mediaTypes: list('video') }), 'ch', ''), true)
  }
  assert.equal(channelStoryObject(gs('stories/channel/ch/s.jpg'), 'ch'), 'stories/channel/ch/s.jpg'); assert.equal(channelStoryObject(web('stories/channel/ch/s.jpg'), 'ch'), null)
})

test('#399 US-3: the cache keys are those already on the disk', () => {
  const path = 'chat_media/room/a.jpg'
  assert.equal(MediaCache.key(path), sha(path)); assert.equal(MediaCache.key(path), createHash('sha256').update('chat_media/room/a.jpg').digest('hex'))
  assert.equal(objectKey(path), `o\n${path}`); assert.equal(objectKey(path, 'p1'), `g\np1\n${path}`)
  const size = pickPhotoSize({ path, need: 300, grid: true, longEdge: 4000, createdAt: 2, since: 1 } as never)
  if (size) assert.match(photoSizePath(path, size)!, /^chat_media\/room\/a@[mx]\.jpg$/)
  assert.equal(photoSizePath(path, 'm' as never), 'chat_media/room/a@m.jpg')
})

test('#399 US-4: a signed read is taken for the very object asked for', async () => {
  const signed = (bucket: string, path: string): string => `https://storage.googleapis.com/${bucket}/${path}?X-Goog-Signature=x`
  assert.equal(signedReadValid(signed(us, 'chat_media/o/a.jpg'), 'chat_media/o/a.jpg'), true)
  assert.equal(signedReadValid(signed(`${us}2`, 'chat_media/o/a.jpg'), 'chat_media/o/a.jpg'), false); assert.equal(signedReadValid(signed(us, 'chat_media/o/b.jpg'), 'chat_media/o/a.jpg'), false)
  const asked: unknown[] = []
  const grants = new ChatMediaGrants(async (_auth, name, data) => { asked.push([name, data]); return { ok: true, resourceURL: data.resourceURL, downloadURL: signed(us, 'chat_media/o/a.jpg'), expiresAtMs: Date.now() + 600_000 } })
  const auth = { signal: new AbortController().signal } as never
  await grants.url(auth, 'chat_media/o/a.jpg', { chatId: 'room', messageId: 'm1' }, new AbortController().signal); await grants.url(auth, 'chat_media/o/a.jpg', { chatId: 'room', messageId: 'm1' }, new AbortController().signal)
  assert.deepEqual(asked, [['authorizeMorseMediaRead', { resourceURL: `gs://${us}/chat_media/o/a.jpg`, chatId: 'room', messageId: 'm1' }]], 'and kept')
})

test('#399 US-5: every request goes to the first bucket, as it did', async () => {
  const asked: string[] = [], before = globalThis.fetch
  globalThis.fetch = (async (url: unknown, init: RequestInit) => { asked.push(`${String(url)}${typeof init.body === 'string' ? ` ${init.body}` : ''}`); return String(url).includes('authorizeMorseMediaRead') ? new Response(JSON.stringify({ result: { ok: true, resourceURL: JSON.parse(String(init.body)).data.resourceURL } })) : new Response('gone', { status: 404 }) }) as typeof fetch
  const credentials = { signal: new AbortController().signal, authorize: async () => ({ idToken: 'i', appCheckToken: 'a' }) } as never, signal = new AbortController().signal
  try {
    const resource = mediaResources(message({ mediaUrl: text(web('chat_media/room/a b.jpg')) }), 'room', 'image', false)[0]!
    await assert.rejects(downloadMedia(credentials, resource, signal, () => {}, () => {}))
    await assert.rejects(storageRange(credentials, 'chat_videos/room/v.mp4', [])(0, 9, signal))
    await assert.rejects(grantedRange(credentials, 'channel_videos/ch/v.mp4', { label: 'x', custom: {}, contentTypes: null, maxBytes: 10 } as never, undefined, [])(0, 9, signal))
    await assert.rejects(readGrantedStorageObject(credentials, 'channel_posts/ch/a.jpg', { label: 'x', custom: {}, contentTypes: null, maxBytes: 10, resend: false } as never, signal, () => {}, () => {}))
  } finally { globalThis.fetch = before }
  const object = (path: string): string => `https://firebasestorage.googleapis.com/v0/b/${us}/o/${encodeURIComponent(path)}`
  const seen = asked.map(line => line.replace(/^https:\/\/\S*authorizeMorseMediaRead /, 'ask '))
  assert.deepEqual([...new Set(seen)].sort(), [`${object('chat_media/room/a b.jpg')}?alt=media`, `${object('chat_videos/room/v.mp4')}?alt=media`, `${object('channel_videos/ch/v.mp4')}?alt=media`, `${object('channel_posts/ch/a.jpg')}?alt=media`,
    `ask {"data":{"resourceURL":"gs://${us}/channel_videos/ch/v.mp4"}}`, `ask {"data":{"resourceURL":"gs://${us}/channel_posts/ch/a.jpg"}}`].sort())
})

test('#399 US-6: a shared copy names the first bucket\'s object, letter by letter', () => {
  assert.equal(sharedObjectAddress(gs('chat_media/room/a.jpg')), true)
  for (const bad of [web('chat_media/room/a.jpg'), gs('chat_media/room/a.jpg', `${us}2`), gs('chat_media/room/a.jpg', us.replace('.', 'x')), gs('profile_photos/room/a.jpg'), gs('chat_media/../a.jpg')]) assert.equal(sharedObjectAddress(bad), false, bad)
  const objects = new Map([['t1', new Map([['m1', [gs('chat_media/room/a.jpg')]]])]])
  assert.deepEqual(sharedTargets([{ path: 'chat_media/room/a.jpg' }], 'm1', objects, ['t1', 't2']), ['t1']); assert.deepEqual(sharedTargets([{ path: null }], 'm1', objects, ['t1']), [])
})
