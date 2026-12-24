import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, before, test } from 'node:test'
import { ChannelsSession } from '../../src/main/accounts/channels'
import { forgetImages } from '../../src/main/accounts/userpic-images'
import { FirestoreReader, type ReadCredentials, type WatchEvents } from '../../src/main/network/firestore-rpc'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'
import * as shapes from '../../src/shared/channel-photo-bytes'

// #637 (the user, 12-24, 0.241.61): «데스크탑은 왜 내 채널 배경화면 안보여? 프로필 사진만 보인다». A channel's cover did not come, or came and
// went: the iPhone's was past the size taken here, and one asked for was let go with every reading of the list and never asked for again.
// The list, its posts and its pictures are read here with the watches recorded and the storage answered by a function.
const at = { seconds: '1790121600', nanos: 0 }, uid = 'me'
const credentials: ReadCredentials = { signal: new AbortController().signal, authorize: async () => ({ idToken: 'id', appCheckToken: 'check', expiresAt: Date.now() + 3600000 }) }
const channel = (id: string, cover = 'c'): [string, FirestoreDocument] => [`${documents}/channels/${id}`, { name: `${documents}/channels/${id}`, updateTime: at, fields: { ownerId: { stringValue: uid }, name: { stringValue: id }, createdAt: { timestampValue: at },
  photoURL: { stringValue: '' }, coverURL: { stringValue: `gs://talky-a38c3.firebasestorage.app/channel_covers/${id}/${cover}.jpg` } } } as unknown as FirestoreDocument]
// A whole JPEG as far as its header is read: a size, a scan and an end.
function jpeg(width: number, height: number): Uint8Array {
  const sof = [0xff, 0xc0, 0, 17, 8, height >> 8, height & 255, width >> 8, width & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]
  return Uint8Array.from([0xff, 0xd8, ...sof, 0xff, 0xda, 0, 12, 3, 1, 0, 2, 0x11, 3, 0x11, 0, 63, 0, 1, 2, 3, 0xff, 0xd9])
}
const settle = () => new Promise(resolve => setTimeout(resolve, 15))
interface Recorded { target: { query?: { structuredQuery?: { from?: { collectionId: string }[] } } }; events: WatchEvents }
const recorded: Recorded[] = [], realWatch = FirestoreReader.prototype.watch, net = globalThis.fetch
let answer = (): Response => new Response(new Uint8Array(jpeg(1080, 1350))), asked = 0
before(() => {
  FirestoreReader.prototype.watch = function (target: unknown, _signal: AbortSignal, events: WatchEvents) { recorded.push({ target: target as Recorded['target'], events }); return () => {} } as typeof realWatch
  globalThis.fetch = (async () => { asked++; return answer() }) as typeof fetch
})
after(() => { FirestoreReader.prototype.watch = realWatch; globalThis.fetch = net })
const last = (collection: string): Recorded => recorded.filter(watch => watch.target.query?.structuredQuery?.from?.[0]?.collectionId === collection).pop()!
function list(...channels: [string, FirestoreDocument][]): void { last('subscriptions').events.snapshot(new Map()); last('channels').events.snapshot(new Map(channels)) }
function opened(): ChannelsSession {
  forgetImages(); asked = 0; answer = () => new Response(new Uint8Array(jpeg(1080, 1350)))
  const session = new ChannelsSession(uid, credentials, () => {}); session.connection(true); session.setVisible(true); return session
}
const cover = (session: ChannelsSession, id = 'a') => session.snapshot.items.find(item => item.id === id)?.cover?.status ?? null

test('#637 a cover the iPhone cut (1024 × 1280 points, three pixels to each) is shown', async () => {
  const session = opened(); answer = () => new Response(new Uint8Array(jpeg(3072, 3840)))
  list(channel('a')); session.showCover({ requestId: 'r1', channelId: 'a' }); await settle()
  assert.equal(cover(session), 'ready'); session.close()
})

test('#637 a list read again keeps the cover of the open channel, as it keeps the pictures', async () => {
  const session = opened(); list(channel('a')); session.showCover({ requestId: 'r1', channelId: 'a' }); await settle()
  session.refresh(); list(channel('a'))
  assert.equal(cover(session), 'ready', 'in the first frame of the list, with nothing asked by the window')
  await settle(); assert.equal(asked, 1)
  session.connection(false); session.connection(true); list(channel('a', 'new')); await settle()
  assert.deepEqual([cover(session), asked], ['ready', 2], 'one changed meanwhile is read')
  session.close()
})

test('#637 a cover asked for before the list is there comes with it', async () => {
  const session = opened(); session.showCover({ requestId: 'r1', channelId: 'a' })
  list(channel('a')); await settle(); assert.equal(cover(session), 'ready'); session.close()
})

test('#637 a cover that did not come is asked for again when the channel is opened again', async () => {
  const session = opened(); answer = () => new Response(null, { status: 404 })
  list(channel('a')); session.showCover({ requestId: 'r1', channelId: 'a' }); await settle(); assert.equal(cover(session), 'error')
  answer = () => new Response(new Uint8Array(jpeg(1080, 1350))); session.hideCover('r1'); session.showCover({ requestId: 'r2', channelId: 'a' }); await settle()
  assert.equal(cover(session), 'ready'); session.close()
})

test('#637 the channel left and opened again has its cover at once, also after another one', async () => {
  const session = opened(); list(channel('a'), channel('b')); session.showCover({ requestId: 'r1', channelId: 'a' }); await settle()
  session.hideCover('r1'); session.showCover({ requestId: 'r2', channelId: 'b' }); await settle(); session.hideCover('r2')
  session.showCover({ requestId: 'r3', channelId: 'a' })
  assert.deepEqual([cover(session), asked], ['ready', 2])
  session.hideCover('r2'); assert.equal(cover(session), 'ready', 'one that is not the open one lets nothing go'); session.close()
})

test('#637 the lock takes the cover out of memory, and the open channel has it again after it', async () => {
  const session = opened(); list(channel('a')); session.showCover({ requestId: 'r1', channelId: 'a' }); await settle()
  const held = (session.cover as unknown as { entries: Map<string, unknown> }).entries
  session.setLocked(true); forgetImages(); assert.equal(held.size, 0)
  session.setLocked(false); list(channel('a')); await settle()
  assert.deepEqual([cover(session), asked], ['ready', 2]); session.close()
})

test('#560 a cover is made 4:5 as on the phones; one waiting in the queue from before still goes', () => {
  const { channelPhotoBytes } = shapes
  assert.deepEqual((shapes as Record<string, unknown>).channelCoverShape, { width: 4, height: 5 })
  assert.doesNotThrow(() => channelPhotoBytes(jpeg(1080, 1350), 'cover'))
  assert.doesNotThrow(() => channelPhotoBytes(jpeg(1600, 600), 'cover'))
  assert.throws(() => channelPhotoBytes(jpeg(1000, 1000), 'cover'))
  for (const file of ['src/renderer/src/photos/profile-photo-worker.ts', 'src/renderer/src/boxes/photo-crop-box.tsx']) assert.match(readFileSync(file, 'utf8'), /channelCoverShape/, file)
})
