import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import * as share from '../../src/main/accounts/forward-media-share'
import { executeShareText } from '../../src/main/storage/forward-table'
import { forwardSourceShape } from '../../src/main/messaging/text-identity'
import { AccountSession } from '../../src/main/accounts/session'
import type { FirestoreDocument } from '../../src/main/network/firestore-values'
import type { MediaSendWire } from '../../src/shared/model'

// Review 11-24 19:2x (B585 (다), step 2 — contracts/B585-channel-forward.md §3 «대화 사본 꼴» · §7 «앱 기다림»): before the
// share card, each chosen chat with a room asks shareMorseForwardMedia {sourceChannelId, sourcePostIds, targetChatId}; what
// it shared goes as the post's media copies — consecutive photos one image message (an album past one), each video its own,
// the post's words the first one's caption, every one isForwarded with forwardSource {kind 'channel', roomId: channel,
// messageId: post}; a video with no length, its size from resourceSizes, its thumbnail the pair's copy, its thumbData the
// post's. Refused (OVER_LIMIT too), an old server, the switch off, a failure or no answer in 130 s (server 120 + 10): the
// card, as step 1. A contact whose 1:1 is not made yet has no targetChatId: the card.
const bucket = 'talky-a38c3.firebasestorage.app'
const take = <T>(name: string): T => {
  const value = (share as Record<string, unknown>)[name]
  assert.equal(typeof value, 'function', name)
  return value as T
}
const gs = (path: string) => `gs://${bucket}/${path}`
const copy = (name: string, root = 'chat_media') => gs(`${root}/chpost_ch1/g17_${name}`)
const str = (value: string) => ({ stringValue: value }), int = (value: number) => ({ integerValue: String(value) })
const list = (values: unknown[]) => ({ arrayValue: { values } })
const blur = '/9j/4AAQSkZJRgABAQAAAQABAAD'
// A post of two photos, a video and a photo, as the apps write one (channel-post-media-document.ts reads the same).
const post = { name: 'projects/talky-a38c3/databases/(default)/documents/channels/ch1/posts/p1', fields: {
  mediaKeys: list([str(gs('channel_posts/ch1/a.jpg')), str(gs('channel_posts/ch1/b.jpg')), str(gs('channel_videos/ch1/v.mp4')), str(gs('channel_posts/ch1/c.jpg'))]),
  mediaTypes: list([str('image'), str('image'), str('video'), str('image')]),
  thumbnailKeys: list([str(''), str(''), str(gs('channel_video_thumbs/ch1/v.jpg')), str('')]),
  thumbDataBase64: list([str(blur), str(''), str(blur), str('')]),
  mediaWidthsPx: list([int(800), int(600), int(1280), int(400)]), mediaHeightsPx: list([int(600), int(800), int(720), int(400)])
} } as unknown as FirestoreDocument
const answered = { sourceURLs: [gs('channel_posts/ch1/a.jpg'), gs('channel_posts/ch1/b.jpg'), gs('channel_videos/ch1/v.mp4'), gs('channel_posts/ch1/c.jpg'), gs('channel_video_thumbs/ch1/v.jpg')],
  resourceURLs: [copy('a.jpg'), copy('b.jpg'), copy('v.mp4', 'chat_videos'), copy('c.jpg'), copy('v.jpg')], resourceSizes: [10, 20, 3000, 40, 5] }

test('the answer: the post\'s shared objects, paired in order with their sources and sizes; anything else is none', () => {
  const read = take<(raw: unknown, postId: string) => unknown>('channelShareAnswer')
  assert.deepEqual(read({ ok: true, shared: [{ postId: 'p1', ...answered }], refused: [] }, 'p1'), answered)
  assert.equal(read({ ok: true, shared: [], refused: [{ postId: 'p1', reason: 'OVER_LIMIT' }] }, 'p1'), null, 'refused')
  assert.equal(read({ ok: false }, 'p1'), null)
  assert.equal(read({ ok: true, shared: [{ postId: 'p2', ...answered }] }, 'p1'), null, 'another post')
  assert.equal(read({ ok: true, shared: [{ postId: 'p1', ...answered, resourceSizes: [1] }] }, 'p1'), null, 'sizes not paired')
  assert.equal(read({ ok: true, shared: [{ postId: 'p1', ...answered, resourceURLs: ['https://example.com/x.jpg', ...answered.resourceURLs.slice(1)] }] }, 'p1'), null, 'not this bucket\'s chat object')
})

test('the copies: consecutive photos one message, each video its own, the words on the first, in the post\'s order', () => {
  const copies = take<(doc: FirestoreDocument, channelId: string, shared: typeof answered, caption: string) => unknown[] | null>('channelPostCopies')
  assert.deepEqual(copies(post, 'ch1', answered, '글귀'), [
    { kind: 'image', urls: [copy('a.jpg'), copy('b.jpg')], caption: '글귀',
      metadata: { mediaWidthPx: 800, mediaHeightPx: 600, imageWidthsPx: [800, 600], imageHeightsPx: [600, 800], thumbData: blur, thumbDatas: [blur, ''] } },
    // Review 19:4x ②: no thumbnailUrl — the placeholder is thumbData only (channel-post-forward-video-shape.test.ts).
    { kind: 'video', urls: [copy('v.mp4', 'chat_videos')], caption: '', fileSize: 3000,
      metadata: { videoWidthPx: 1280, videoHeightPx: 720, thumbData: blur } },
    { kind: 'image', urls: [copy('c.jpg')], caption: '', metadata: { mediaWidthPx: 400, mediaHeightPx: 400 } }])
  // A source the server did not pair: no copies — the card goes. (A video's thumbnail copy is not needed — review 19:4x ②.)
  assert.equal(copies(post, 'ch1', { ...answered, sourceURLs: answered.sourceURLs.slice(1), resourceURLs: answered.resourceURLs.slice(1), resourceSizes: answered.resourceSizes.slice(1) }, ''), null)
  assert.equal(copies({ ...post, fields: { ...post.fields, mediaKeys: list([]) } } as FirestoreDocument, 'ch1', answered, ''), null, 'no media')
})

test('the call: once per chosen chat, 130 s, switch on; a target the server did not share, or that failed, gets none', async () => {
  const Share = (share as Record<string, unknown>).ChannelForwardShare as (new (...args: unknown[]) => { shared(channelId: string, postId: string, targets: string[], signal: AbortSignal): Promise<Map<string, unknown>> }) | undefined
  assert.equal(typeof Share, 'function', 'ChannelForwardShare')
  assert.equal((share as Record<string, unknown>).channelShareLimitMs, 130_000)
  const calls: unknown[] = []
  const call = async (_auth: unknown, name: string, data: Record<string, unknown>, _signal: AbortSignal, options: { timeout?: number }) => {
    calls.push([name, data, options.timeout])
    if (data.targetChatId === 'c2') throw Object.assign(new Error('old'), { code: 'invalid-argument', reason: 'INVALID_REQUEST' })
    return data.targetChatId === 'c3' ? { ok: true, shared: [], refused: [{ postId: 'p1', reason: 'OVER_LIMIT' }] } : { ok: true, shared: [{ postId: 'p1', ...answered }], refused: [] }
  }
  const on = new Share!({}, async () => true, call)
  const found = await on.shared('ch1', 'p1', ['c1', 'c2', 'c3'], new AbortController().signal)
  assert.deepEqual([...found.keys()], ['c1'])
  assert.deepEqual(calls[0], ['shareMorseForwardMedia', { sourceChannelId: 'ch1', sourcePostIds: ['p1'], targetChatId: 'c1' }, 130_000])
  const off = new Share!({}, async () => false, call)
  calls.length = 0
  assert.equal((await off.shared('ch1', 'p1', ['c1'], new AbortController().signal)).size, 0)
  assert.equal(calls.length, 0, 'the switch off: no call, the card')
})

const me = 'RAk6me'
function db(): Database.Database {
  const value = new Database(':memory:')
  value.exec(`CREATE TABLE forward_receipts (operation_id TEXT PRIMARY KEY, request_digest TEXT NOT NULL, content_digest TEXT NOT NULL);
    CREATE TABLE forward_jobs (operation_id TEXT PRIMARY KEY, content TEXT NOT NULL, targets TEXT NOT NULL, next INTEGER NOT NULL DEFAULT 0, created_at REAL NOT NULL);
    CREATE TABLE intents (sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, chat_id TEXT NOT NULL, wire TEXT, digest TEXT NOT NULL, created_at REAL NOT NULL,
      state TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', upload TEXT, source BLOB, source_digest TEXT, upload_request_digest TEXT, forward_operation_id TEXT);`)
  return value
}
const wires = (value: Database.Database): MediaSendWire[] => (value.prepare('SELECT wire FROM intents ORDER BY sequence').all() as { wire: string }[]).map(row => JSON.parse(row.wire))
const card = '📢 [채널] 채널을 공유했어요\nhttps://talky-a38c3.web.app/channel/ch1/post/p1'
const prepared = [
  { kind: 'image', urls: [copy('a.jpg'), copy('b.jpg')], caption: '글귀', metadata: { mediaWidthPx: 800, mediaHeightPx: 600, imageWidthsPx: [800, 600], imageHeightsPx: [600, 800], thumbData: blur, thumbDatas: [blur, ''] } },
  { kind: 'video', urls: [copy('v.mp4', 'chat_videos')], caption: '', fileSize: 3000, metadata: { videoWidthPx: 1280, videoHeightPx: 720, thumbData: blur } }]

test('the queue: a chat the server shared with gets the copies, the others the card; ids follow the chat\'s own', () => {
  const value = db()
  executeShareText(value, me, { kind: 'enqueue-share-text', request: { id: 'op1', targets: [{ chatId: 'c1', messageId: 'm1' }, { chatId: 'c2', messageId: 'm2' }] }, text: card,
    channelCopies: { source: { channelId: 'ch1', postId: 'p1' }, copies: { c1: prepared } } } as never)
  const rows = wires(value)
  assert.deepEqual(rows.map(wire => [wire.chatId, wire.type]), [['c1', 'image'], ['c1', 'video'], ['c2', 'text']])
  const [album, video, text] = rows
  assert.equal(album!.id, 'm1')
  assert.match(video!.id, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
  assert.notEqual(video!.id, 'm1')
  assert.deepEqual([album!.mediaUrl, album!.mediaKeys, album!.imageCaption, album!.isForwarded, album!.forwardSource],
    [copy('a.jpg'), [copy('a.jpg'), copy('b.jpg')], '글귀', true, { kind: 'channel', roomId: 'ch1', messageId: 'p1' }])
  assert.deepEqual([video!.mediaUrl, video!.thumbnailUrl, video!.fileSize, video!.videoWidthPx, video!.videoDuration, video!.thumbData, video!.videoCaption],
    [copy('v.mp4', 'chat_videos'), undefined, 3000, 1280, undefined, blur, undefined])
  assert.equal(text!.text, card)
  assert.ok(!('isForwarded' in text!))
  // The same again with other copies is another operation's content.
  assert.throws(() => executeShareText(value, me, { kind: 'enqueue-share-text', request: { id: 'op1', targets: [{ chatId: 'c1', messageId: 'm1' }, { chatId: 'c2', messageId: 'm2' }] }, text: card } as never))
  // A copy that names anything but this bucket's chat object, or a 1:1 not made yet, is refused.
  assert.throws(() => executeShareText(db(), me, { kind: 'enqueue-share-text', request: { id: 'op1', targets: [{ chatId: 'c1', messageId: 'm1' }] }, text: card,
    channelCopies: { source: { channelId: 'ch1', postId: 'p1' }, copies: { c1: [{ ...prepared[0]!, urls: [gs('channel_posts/ch1/a.jpg')] }] } } } as never))
  assert.throws(() => executeShareText(db(), me, { kind: 'enqueue-share-text', request: { id: 'op1', targets: [{ chatId: 'new1', messageId: 'm1', peerUid: 'u1' }] }, text: card,
    channelCopies: { source: { channelId: 'ch1', postId: 'p1' }, copies: { new1: prepared } } } as never))
})

test('the digest knows the channel header, as the server\'s canonical does', () => {
  assert.deepEqual(forwardSourceShape({ kind: 'channel', roomId: 'ch1', messageId: 'p1' }), { kind: 'channel', roomId: 'ch1', messageId: 'p1' })
  assert.match(readFileSync('src/shared/model.ts', 'utf8'), /export interface ForwardWireSource \{ kind: 'chat' \| 'inquiry' \| 'channel'; roomId: string; messageId: string \}/)
})

test('main: the chats with a room are asked, the post read as it is; a 1:1 not made yet is not', async () => {
  const forward = (AccountSession.prototype as unknown as { forwardChannelPostLink(this: unknown, request: unknown): Promise<void> }).forwardChannelPostLink
  const asked: unknown[] = [], queued: unknown[] = []
  const owner = {
    closed: false, locked: false, isOpenChat: () => false, credentials: { signal: new AbortController().signal }, profile: { uid: me },
    contacts: { contactPeer: (uid: string) => ({ uid, displayName: uid }) },
    channels: { shareText: () => card, forwardPost: () => ({ doc: post, text: '글귀' }) },
    forwardDestination: (chatId: string) => ({ chatId }),
    channelPostShareOn: async () => false, channelShare: () => ({ shared: async (channelId: string, postId: string, targets: string[]) => { asked.push([channelId, postId, targets]); return new Map([['c1', answered]]) } }),
    delivery: {
      pendingDirect: (chatId: string) => chatId.startsWith('new_'),
      findDirect: async () => null, openDirect: async (peer: { uid: string }) => `new_${peer.uid}`,
      enqueueShareText: async (request: unknown, _prepare: unknown, copies: unknown) => { queued.push([request, copies]) }
    }
  }
  const request = { id: 'op1', share: { requestId: 'r', channelId: 'ch1', channelVersion: '1:1', post: { id: 'p1', revision: 'a'.repeat(64) } },
    targets: [{ chatId: 'c1', messageId: 'm1' }, { chatId: 'c2', messageId: 'm2' }], contacts: [{ uid: 'u3', messageId: 'm3' }] }
  await forward.call(owner, request)
  assert.deepEqual(asked, [['ch1', 'p1', ['c1', 'c2']]])
  const [chats, copies] = queued[0] as [unknown, { source: unknown; copies: Record<string, unknown[]> }]
  assert.deepEqual(chats, { id: 'op1', targets: [{ chatId: 'c1', messageId: 'm1' }, { chatId: 'c2', messageId: 'm2' }, { chatId: 'new_u3', messageId: 'm3' }] })
  assert.deepEqual(copies.source, { channelId: 'ch1', postId: 'p1' })
  assert.deepEqual(Object.keys(copies.copies), ['c1'])
  assert.equal(copies.copies.c1!.length, 3)
})
