import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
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
import { channelPostCopies, sharedObjectAddress, sharedTargets } from '../../src/main/accounts/forward-media-share'
import { photoSizePath } from '../../src/shared/photo-sizes'
import { placeURL, seoulBucket, splitPlace } from '../../src/main/media/storage-place'

// #399 (contracts/399-two-buckets.md §10): the second bucket, by the name the user gave it and made it with (§0).
const us = 'talky-a38c3.firebasestorage.app', kr = 'morse-media-kr'
const web = (path: string, bucket = kr): string => `https://firebasestorage.googleapis.com/v0/b/${bucket}/o/${encodeURIComponent(path)}?alt=media&token=t`, gs = (path: string, bucket = kr): string => `gs://${bucket}/${path}`
const text = (value: string) => ({ stringValue: value }), list = (...values: string[]) => ({ arrayValue: { values: values.map(text) } })
const message = (fields: Record<string, unknown>) => ({ name: 'projects/p/databases/(default)/documents/chats/room/messages/m1', fields }) as never
const one = (raw: string, kind = 'image', scope: 'chat' | 'inquiry' = 'chat') => mediaResources(message({ mediaUrl: text(raw) }), 'room', kind, false, scope)[0]!
const signed = (bucket: string, path: string): string => `https://storage.googleapis.com/${bucket}/${path}?X-Goog-Signature=x`

test('#399 KR-0: two names are read and no other, letter by letter', () => {
  assert.equal(seoulBucket, kr)
  for (const other of ['morse-media-kr2', 'morse-media-kr.evil.example', 'Morse-Media-KR', 'morse-kr-media', 'talky-a38c3-morse-kr']) {
    assert.equal(one(web('chat_media/room/a.jpg', other)).path, null, other); assert.equal(one(gs('chat_media/room/a.jpg', other)).path, null, other)
    assert.equal(sharedObjectAddress(gs('chat_media/room/a.jpg', other)), false, other); assert.throws(() => splitPlace(gs('chat_media/room/a.jpg', other)), other)
  }
})

test('#399 KR-1: its addresses carry the bucket on, under the same rules for the path', () => {
  for (const form of [web, gs]) {
    assert.equal(one(form('chat_media/room/a b.jpg')).path, gs('chat_media/room/a b.jpg')); assert.equal(one(form('chat_videos/room/v.mp4'), 'video').streamable, true)
    assert.equal(one(form('inquiry_media/room/i.jpg'), 'image', 'inquiry').path, gs('inquiry_media/room/i.jpg'))
    assert.equal(channelPostCardPath(form('channel_posts/ch/a.jpg'), 'ch'), gs('channel_posts/ch/a.jpg')); assert.equal(ownStoryMediaPath(form('stories/user/me/s.jpg'), 'me'), gs('stories/user/me/s.jpg'))
    for (const bad of ['chat_media/room/../x.jpg', 'chat_media/other/a/b.jpg', 'chat_media/room/a.e2e', 'profile_photos/room/a.jpg']) assert.equal(one(form(bad)).path, null, bad)
    assert.equal(one(form(`sticker_files/${'a'.repeat(64)}.png`), 'sticker').path, null, 'stickers are the first bucket\'s (§2-7)')
  }
  assert.equal(channelStoryObject(gs('stories/channel/ch/s.jpg'), 'ch'), gs('stories/channel/ch/s.jpg'))
  assert.deepEqual(one(gs('chat_media/other/a.jpg')).shared, { chatId: 'room', messageId: 'm1' })
  assert.equal(photoSizePath(gs('chat_media/room/a.jpg'), 'm' as never), gs('chat_media/room/a@m.jpg'), 'a size copy is beside its original'); assert.equal(photoSizePath(gs('profile_photos/room/a.jpg'), 'm' as never), null)
})

test('#399 KR-2: any other bucket gives no place, so nothing is asked', () => {
  for (const other of [`${kr}2`, `${kr}.evil.example`, kr.toUpperCase(), kr.slice(0, -1), '', `${kr}%2e`]) for (const form of [web, gs]) {
    const seen = one(form('chat_media/room/a.jpg', other)); assert.deepEqual([seen.path, seen.summary.available], [null, false], other)
    assert.equal(channelPostCardPath(form('channel_posts/ch/a.jpg', other), 'ch'), null); assert.throws(() => ownStoryMediaPath(form('stories/user/me/s.jpg', other), 'me')); assert.equal(sharedObjectAddress(form('chat_media/room/a.jpg', other)), false)
  }
})

test('#399 KR-3: the same path in the two buckets is two objects to every cache', () => {
  const [a, b] = [one(web('chat_media/room/a.jpg', us)).path!, one(web('chat_media/room/a.jpg')).path!]
  assert.notEqual(MediaCache.key(a), MediaCache.key(b)); assert.notEqual(objectKey(a), objectKey(b)); assert.notEqual(objectKey(a, 'p'), objectKey(b, 'p'))
})

test('#399 KR-4: a signed read is asked for the bucket named and taken for it alone; the two are kept apart', async () => {
  const path = 'chat_media/o/a.jpg', asked: string[] = []; let answerWith = kr
  assert.equal(signedReadValid(signed(kr, path), gs(path)), true); assert.equal(signedReadValid(signed(us, path), gs(path)), false); assert.equal(signedReadValid(signed(kr, path), path), false)
  const grants = new ChatMediaGrants(async (_auth, _name, data) => { asked.push(String(data.resourceURL)); return { ok: true, resourceURL: data.resourceURL, downloadURL: signed(answerWith, path), expiresAtMs: Date.now() + 600_000 } })
  const auth = { signal: new AbortController().signal } as never, grant = { chatId: 'room', messageId: 'm1' }, signal = new AbortController().signal
  assert.equal(await grants.url(auth, gs(path), grant, signal), signed(kr, path)); answerWith = us; assert.equal(await grants.url(auth, path, grant, signal), signed(us, path))
  assert.deepEqual(asked, [gs(path), gs(path, us)]); await assert.rejects(grants.url(auth, gs(path), grant, signal, true), 'the first bucket\'s signature for the second\'s object')
})

test('#399 KR-5: every request goes to the bucket named; missing or cut there, the other is not asked', async () => {
  const saved = globalThis.fetch, credentials = { signal: new AbortController().signal, authorize: async () => ({ idToken: 'i', appCheckToken: 'a' }) } as never, signal = new AbortController().signal
  const check = { label: 'x', custom: {}, contentTypes: null, maxBytes: 10, resend: false } as never
  for (const way of ['missing', 'cut'] as const) {
    const asked: string[] = []
    globalThis.fetch = (async (url: unknown, init: RequestInit) => { asked.push(`${String(url)} ${typeof init.body === 'string' ? init.body : ''}`)
      if (String(url).includes('authorizeMorseMediaRead')) return new Response(JSON.stringify({ result: { ok: true, resourceURL: JSON.parse(String(init.body)).data.resourceURL } }))
      if (way === 'cut') throw new TypeError('fetch failed'); return new Response('', { status: 404 }) }) as typeof fetch
    try {
      await assert.rejects(downloadMedia(credentials, one(web('chat_media/room/a.jpg')), signal, () => {}, () => {}))
      await assert.rejects(storageRange(credentials, gs('chat_videos/room/v.mp4'), [])(0, 9, signal)); await assert.rejects(grantedRange(credentials, gs('channel_videos/ch/v.mp4'), check, undefined, [])(0, 9, signal))
      await assert.rejects(readGrantedStorageObject(credentials, gs('channel_posts/ch/a.jpg'), check, signal, () => {}, () => {}))
    } finally { globalThis.fetch = saved }
    assert.ok(asked.length >= 6); assert.deepEqual(asked.filter(line => line.includes(us) || !line.includes(kr)), [], way)
    assert.ok(asked.some(line => line.startsWith(`https://firebasestorage.googleapis.com/v0/b/${kr}/o/chat_media%2Froom%2Fa.jpg?alt=media`)))
  }
})

test('#399 KR-6: an album of both, each place judged alone', () => {
  const album = mediaResources(message({ mediaKeys: list(web('chat_media/room/1.jpg', us), web('chat_media/room/2.jpg'), web('chat_media/room/3.jpg', `${kr}2`), gs('chat_media/room/4.jpg')) }), 'room', 'image', false)
  assert.deepEqual(album.map(item => [item.path, item.summary.available, item.summary.index]), [['chat_media/room/1.jpg', true, 0], [gs('chat_media/room/2.jpg'), true, 1], [null, false, 2], [gs('chat_media/room/4.jpg'), true, 3]])
})

test('#399 KR-7: a forward pairs objects by bucket and path, and names the one the server shared', () => {
  const objects = new Map([['t1', new Map([['m1', [gs('chat_media/room/a.jpg')]]])]])
  assert.deepEqual(sharedTargets([{ path: gs('chat_media/room/a.jpg') }], 'm1', objects, ['t1']), ['t1']); assert.deepEqual(sharedTargets([{ path: 'chat_media/room/a.jpg' }], 'm1', objects, ['t1']), [], 'the first bucket\'s of the same name')
  const post = message({ mediaKeys: list(gs('channel_posts/ch/a.jpg')), mediaTypes: list('image'), mediaWidthsPx: { arrayValue: { values: [{ integerValue: '10' }] } }, mediaHeightsPx: { arrayValue: { values: [{ integerValue: '10' }] } } })
  const shared = (source: string) => ({ sourceURLs: [source], resourceURLs: [gs('chat_media/chpost_ch/g1_a.jpg')], resourceSizes: [5] })
  assert.deepEqual(channelPostCopies(post, 'ch', shared(web('channel_posts/ch/a.jpg')), '')?.map(copy => copy.urls), [[gs('chat_media/chpost_ch/g1_a.jpg')]]); assert.equal(channelPostCopies(post, 'ch', shared(gs('channel_posts/ch/a.jpg', us)), ''), null)
  assert.equal(channelPostMedia(post, 'ch').items[0]!.path, gs('channel_posts/ch/a.jpg'))
})

test('#399: the name is this app\'s own, and what it is not for does not know it', () => {
  const place = readFileSync('src/main/media/storage-place.ts', 'utf8'); assert.match(place, /export const seoulBucket = 'morse-media-kr'\n/)
  assert.equal(placeURL('chat_media/room/a b.jpg'), `https://firebasestorage.googleapis.com/v0/b/${us}/o/chat_media%2Froom%2Fa%20b.jpg`)
  // §5, §6: of what is sent, only a chat's and an inquiry's files know it (b0241-seoul-upload-399); pictures of people, groups and channels, posts, stories and stickers do not.
  for (const file of ['network/storage-object', 'network/profile-photo-upload-api', 'network/group-photo-upload-api', 'network/channel-photo-upload-api', 'network/channel-post-photo-upload-api', 'network/story-photo-upload-api', 'network/story-video-upload-api'])
    assert.doesNotMatch(readFileSync(`src/main/${file}.ts`, 'utf8'), /storage-place|seoul/i, file)
  assert.doesNotMatch(place, /electron'/)
})
