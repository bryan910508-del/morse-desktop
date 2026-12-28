import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import './b384-dom-stub'
import { planPostShare, postToShare } from '../../src/main/accounts/channel-post-share'
import { ChannelForwardShare, channelPostAnswer } from '../../src/main/accounts/forward-media-share'
import { AccountSession } from '../../src/main/accounts/session'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'
import { sentWire } from '../../src/main/messaging/outbox'
import { executeForward, executeShareText } from '../../src/main/storage/forward-table'
import { executeForwardBatch } from '../../src/main/storage/forward-batch-table'
import { localChatMessage } from '../../src/renderer/src/history/local-media'
import type { SendWire } from '../../src/shared/model'
import type { PostCard } from '../../src/shared/post-card'

// #993 (the user 12-26, contracts/993-share-channel-post.md §2 · «서버 답» ㉠): any post of a channel this account is in goes to friends — as
// itself where everyone may see it, else as a card. The server says which; the app never puts a private channel's link in place of either.
const me = 'RAk6me', str = (value: string) => ({ stringValue: value }), list = (values: unknown[]) => ({ arrayValue: { values } }), at = { seconds: '1795770000', nanos: 0 }
const bucket = 'gs://talky-a38c3.firebasestorage.app'
const photo = { mediaKeys: list([str(`${bucket}/channel_posts/ch1/a.jpg`)]), mediaTypes: list([str('image')]), mediaWidthsPx: list([{ integerValue: '800' }]), mediaHeightsPx: list([{ integerValue: '600' }]) }
const doc = (fields: object): FirestoreDocument => ({ name: `${documents}/channels/ch1/posts/p1`, updateTime: at, createTime: at, fields: { channelId: str('ch1'), authorId: str('owner'), visibility: str('public'), text: str('글'), createdAt: { timestampValue: at }, ...fields } }) as unknown as FirestoreDocument
const open = { openToAll: { booleanValue: true } }, members = { visibility: str('subscribers') }, long = '가'.repeat(1025)
const post = (isPublic: boolean, fields: object) => postToShare(me, { id: 'ch1', name: '채널', isPublic }, doc(fields))
const shared = { sourceURLs: [`${bucket}/channel_posts/ch1/a.jpg`], resourceURLs: [`${bucket}/chat_media/chpost_ch1/g1_a.jpg`], resourceSizes: [10] }
const card: PostCard = { channelId: 'ch1', postId: 'p1', channelName: '채널', photo: '', isPublic: false, kind: 'image', blur: '' }
const wireCard = { v: 1, channelId: 'ch1', postId: 'p1', channelName: '채널', channelPhoto: '', isPublic: false, kind: 'image', blur: '' }

test('who may see it: the author\'s «전체 공개» in a private channel, and only that', () => {
  assert.deepEqual([post(true, {}).open, post(true, members).open, post(false, {}).open, post(false, open).open, post(false, { ...open, ...members }).open], [true, false, false, true, false])
})

test('each chat is asked for with cards, the first alone; an answer is its objects or its card', async () => {
  const asked: { targetChatId: string; cards?: unknown }[] = []
  const share = new ChannelForwardShare({} as never, async () => true, (async (_auth: unknown, name: string, data: { targetChatId: string }) => { assert.equal(name, 'shareMorseForwardMedia'); asked.push(data)
    return data.targetChatId === 'c1' ? { ok: true, shared: [{ postId: 'p1', ...shared }], cards: [] } : data.targetChatId === 'c2' ? { ok: true, shared: [], cards: [{ postId: 'p1', postCard: wireCard }] } : { ok: true, shared: [], refused: [{ postId: 'p1', reason: 'SOURCE_UNAVAILABLE' }] } }) as never)
  const live = new AbortController().signal, answers = await share.answers('ch1', 'p1', ['c1', 'c2', 'c3'], live)
  assert.deepEqual([...answers], [['c1', { shared }], ['c2', { card }]])
  assert.deepEqual(asked[0], { sourceChannelId: 'ch1', sourcePostIds: ['p1'], cards: true, targetChatId: 'c1' })
  asked.length = 0; await share.shared('ch1', 'p1', ['c1'], live)
  assert.deepEqual(asked, [{ sourceChannelId: 'ch1', sourcePostIds: ['p1'], targetChatId: 'c1' }], 'with the switch off, as an older app asks')
})

test('a card of another post, or one this app cannot read, is no answer', () => {
  const answer = (postCard: object, postId = 'p1') => channelPostAnswer({ ok: true, shared: [], cards: [{ postId, postCard }] }, 'ch1', 'p1')
  assert.deepEqual(answer(wireCard), { card }); assert.equal(answer({ ...wireCard, v: 2 }), null); assert.equal(answer(wireCard, 'p2'), null)
  assert.equal(answer({ ...wireCard, postId: 'p2' }), null); assert.equal(answer({ ...wireCard, channelId: 'ch2' }), null); assert.equal(channelPostAnswer({ ok: false, cards: [{ postId: 'p1', postCard: wireCard }] }, 'ch1', 'p1'), null)
})

test('what each chat gets: the post, its card, or its link only where the link opens', () => {
  const answers = new Map([['copies', { shared }], ['card', { card }]]), chats = ['copies', 'card', 'none']
  const plan = (isPublic: boolean, fields: object) => { const { sends, link, unsent } = planPostShare(post(isPublic, { ...photo, ...fields }), chats, answers); return [Object.entries(sends).map(([chat, send]) => `${chat}:${Object.keys(send).join('+')}`).join(' '), link, unsent.join()] }
  assert.deepEqual(plan(true, {}), ['copies:copies card:card', true, ''], 'a public channel: the chat with no answer gets the link')
  assert.deepEqual(plan(false, open), ['copies:copies card:card', false, 'none'], 'a private one: not sent there, and said')
  assert.deepEqual(plan(true, members), ['card:card', false, 'copies,none'], 'subscribers only: its link does not open, and photos the server gives with its switch off do not go (#1050)')
  assert.deepEqual(plan(true, { text: str(long) }), ['copies:copies+words card:card', true, ''], 'words too long for a caption follow it')
  const words = planPostShare(post(false, open), ['a', 'b'], new Map()); assert.deepEqual(words, { sends: { a: { words: '글' }, b: { words: '글' } }, link: false, unsent: [] }, 'words alone need nothing of the server')
  assert.deepEqual(planPostShare(post(false, {}), ['a'], new Map()).unsent, ['a'], 'closed words only as the card the server makes')
  const copies = planPostShare(post(true, { ...photo, text: str(long) }), ['copies'], answers).sends.copies!; assert.equal(copies.copies![0]!.caption, ''); assert.equal(copies.words, long)
})

const store = () => { const db = new Database(':memory:')
  db.exec(`CREATE TABLE forward_receipts (operation_id TEXT PRIMARY KEY, request_digest TEXT NOT NULL, content_digest TEXT NOT NULL);
    CREATE TABLE forward_jobs (operation_id TEXT PRIMARY KEY, content TEXT NOT NULL, targets TEXT NOT NULL, next INTEGER NOT NULL DEFAULT 0, created_at REAL NOT NULL);
    CREATE TABLE forward_job_parts (operation_id TEXT NOT NULL, item_index INTEGER NOT NULL, part_index INTEGER NOT NULL, source BLOB NOT NULL, PRIMARY KEY(operation_id,item_index,part_index));
    CREATE TABLE upload_parts (intent_id TEXT NOT NULL, part_index INTEGER NOT NULL, descriptor TEXT NOT NULL, source BLOB NOT NULL, session TEXT, PRIMARY KEY(intent_id,part_index));
    CREATE TABLE intents (sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, chat_id TEXT NOT NULL, wire TEXT, digest TEXT NOT NULL, created_at REAL NOT NULL,
      state TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', upload TEXT, source BLOB, source_digest TEXT, upload_request_digest TEXT, forward_operation_id TEXT);`)
  return { db, wires: () => (db.prepare('SELECT wire FROM intents ORDER BY sequence').all() as { wire: string }[]).map(row => JSON.parse(row.wire) as SendWire & Record<string, unknown>) } }
const link = '📢 [채널] 채널을 공유했어요\nhttps://morsemessenger.web.app/channel/ch1/post/p1', from = { kind: 'channel', roomId: 'ch1', messageId: 'p1' }
const queue = (db: Database.Database, targets: object[], channelPost: object, newChatAutoDelete = 0) => executeShareText(db, me, { kind: 'enqueue-share-text', request: { id: 'op1', targets }, text: link, newChatAutoDelete, channelPost } as never)

test('the queue: a card is one text naming the post, a long post its photos and then its words, and a new chat is named with its first message', () => {
  const { db, wires } = store(), copies = planPostShare(post(true, { ...photo, text: str(long) }), ['c1'], new Map([['c1', { shared }]])).sends.c1!
  queue(db, [{ chatId: 'c1', messageId: 'm1' }, { chatId: 'c2', messageId: 'm2', peerUid: 'u2' }, { chatId: 'c3', messageId: 'm3' }], { source: { channelId: 'ch1', postId: 'p1' }, link: true, sends: { c1: copies, c2: { card } } }, 86400)
  const [media, words, sentCard, plain] = wires() as Record<string, unknown>[]
  assert.deepEqual([media!.type, media!.id, media!.imageCaption, media!.forwardSource], ['image', 'm1', undefined, from]); assert.deepEqual([words!.type, words!.text, words!.isForwarded, words!.forwardSource], ['text', long, true, from]); assert.notEqual(words!.id, 'm1')
  assert.deepEqual(sentCard, { id: 'm2', chatId: 'c2', senderId: me, type: 'text', text: link, isSilent: false, isEncrypted: false, protocolVersion: 3, isForwarded: true, forwardSource: from, postCard: card, peerUid: 'u2', chatType: 'direct', autoDeleteSeconds: 86400, autoDeleteMyOnly: false })
  assert.deepEqual([plain!.text, plain!.forwardSource], [link, undefined])
  const sent = sentWire(sentCard as unknown as SendWire) as unknown as Record<string, unknown>
  assert.ok(!('postCard' in sent)); assert.equal(sent.forwardSource, sentCard!.forwardSource); assert.equal(sentWire(plain as never), plain)
})

test('the queue refuses a chat with nothing to give it, where the link does not open', () => {
  const targets = [{ chatId: 'c1', messageId: 'm1' }, { chatId: 'c2', messageId: 'm2' }], source = { channelId: 'ch1', postId: 'p1' }
  for (const broken of [{ source, link: false, sends: { c1: { card } } }, { source, link: true, sends: { c9: { card } } }, { source, link: true, sends: { c1: {} } }, { source, link: true, sends: { c1: { card: { ...card, postId: 'p2' } } } }, { source, link: true, sends: { c1: { card, words: '글' } } }]) {
    const { db, wires } = store(); assert.throws(() => queue(db, targets, broken)); assert.equal(wires().length, 0)
  }
})

test('a card forwarded again keeps its header whatever was chosen for names, and is drawn as a card on its way', () => {
  const source = { chatId: 'from', messageId: 'a1', version: '1:0' }, drop = 'names' as const
  const one = store(); executeForward(one.db, me, { kind: 'enqueue-forward', request: { id: '00000000-0000-4000-8000-000000000001', source, targets: [{ chatId: 'c1', messageId: 'm1' }], drop }, text: '채널\nhttps://…', isSilent: false, postCard: card } as never)
  const two = store(); executeForwardBatch(two.db, me, { kind: 'enqueue-forward-batch', request: { id: '00000000-0000-4000-8000-000000000002', sources: [source, { ...source, messageId: 'a2' }], targets: [{ chatId: 'c1', messageIds: ['m1', 'm2'] }], drop }, content: [{ kind: 'text', text: '채널\nhttps://…', isSilent: false, postCard: card }, { kind: 'text', text: '글', isSilent: false }] } as never)
  for (const { wires } of [one, two]) { const wire = wires()[0]! as Record<string, unknown>; assert.deepEqual([wire.isForwarded, wire.forwardSource, wire.postCard], [true, { kind: 'chat', roomId: 'from', messageId: 'a1' }, card]) }
  assert.equal((two.wires()[1] as Record<string, unknown>).forwardSource, undefined, 'the words beside it: as chosen')
  const shown = localChatMessage({ id: 'm1', chatId: 'c1', sequence: 1, text: link, createdAt: 1000, state: 'queued', reason: '', busy: false, retryable: false, forwarded: true, postCard: card }, me)
  assert.deepEqual(shown.postCard, card); assert.equal(shown.kind, 'text')
})

const share = (AccountSession.prototype as unknown as { forwardChannelPostLink(this: unknown, request: unknown): Promise<{ sent: number; unsent: { chats: string[]; contacts: string[] } }> }).forwardChannelPostLink
const request = { id: 'op1', share: { requestId: 'other list', channelId: 'ch1', channelVersion: '9:9', post: { id: 'p1', revision: 'f'.repeat(64) } }, targets: [{ chatId: 'c1', messageId: 'm1' }], contacts: [{ uid: 'u2', messageId: 'm2' }, { uid: 'u3', messageId: 'm3' }] }
function account(options: { isPublic: boolean; fields: object; rooms?: string[]; answers?: [string, object][]; feed?: boolean }) {
  const log: { queued: unknown[][]; asked: unknown[][]; rooms: string[][]; discarded: string[] } = { queued: [], asked: [], rooms: [], discarded: [] }
  const self = Object.assign(Object.create(AccountSession.prototype) as object, { closed: false, locked: false, isOpenChat: () => false, credentials: { signal: new AbortController().signal }, profile: { uid: me }, channelPostShareOn: async () => true,
    contacts: { contactPeer: (uid: string) => ({ uid, displayName: uid }) }, forwardDestination: (chatId: string) => ({ chatId }), sharedPost: null,
    channels: { sharedChannel: () => ({ id: 'ch1', name: '채널', isPublic: options.isPublic }), posts: { listed: () => options.feed ? null : doc(options.fields) } }, channelHome: { feedPost: () => options.feed ? doc(options.fields) : null },
    channelShare: () => ({ answers: async (...args: unknown[]) => { log.asked.push(args); return new Map(options.answers ?? []) } }),
    delivery: { findDirect: async (uid: string) => uid === 'u2' ? 'c2' : null, openDirect: async (peer: { uid: string }) => `new_${peer.uid}`, madeRooms: async (chats: string[]) => { log.rooms.push(chats); return chats.filter(chat => !options.rooms || options.rooms.includes(chat)) },
      discardEmptyDirect: async (chat: string) => { log.discarded.push(chat); return true }, enqueueShareText: async (...args: unknown[]) => { log.queued.push(args) } } })
  return { self, log }
}

test('a private channel\'s closed post goes as cards, a friend with no chat yet too; the one the server could not serve is not sent to', async () => {
  const { self, log } = account({ isPublic: false, fields: photo, answers: [['c1', { card }], ['new_u3', { card }]] })
  assert.deepEqual(await share.call(self, request), { sent: 2, unsent: { chats: [], contacts: ['u2'] } })
  assert.deepEqual(log.rooms, [['c1', 'c2', 'new_u3']], 'the room is made before the server is asked'); assert.deepEqual(log.asked[0]!.slice(0, 3), ['ch1', 'p1', ['c1', 'c2', 'new_u3']])
  const [chats, text, , , , sends] = log.queued[0]!
  assert.deepEqual((chats as { targets: unknown[] }).targets, [{ chatId: 'c1', messageId: 'm1' }, { chatId: 'new_u3', messageId: 'm3' }]); assert.equal((text as () => string)(), link)
  assert.deepEqual(sends, { source: { channelId: 'ch1', postId: 'p1' }, sends: { c1: { card }, new_u3: { card } }, link: false })
})

test('no one could be served: said so, and the chat opened for it goes again', async () => {
  const { self, log } = account({ isPublic: false, fields: photo, rooms: ['c1', 'c2'] })
  await assert.rejects(share.call(self, request), (error: Error) => error.message === '지금 전달할 수 없어요')
  assert.deepEqual(log.asked[0]![2], ['c1', 'c2'], 'a room the server would not make is not asked for'); assert.equal(log.queued.length, 0); assert.deepEqual(log.discarded, ['new_u3'])
})

test('words everyone may see need no answer; a post is found in the feed as well, whatever list it was opened from', async () => {
  const { self, log } = account({ isPublic: false, fields: open, feed: true })
  assert.deepEqual(await share.call(self, request), { sent: 3, unsent: { chats: [], contacts: [] } }); assert.equal(log.asked.length + log.rooms.length, 0)
  assert.deepEqual(Object.values((log.queued[0]![5] as { sends: object }).sends), [{ words: '글' }, { words: '글' }, { words: '글' }])
  Object.assign(self, { channelHome: { feedPost: () => null } }); assert.deepEqual(await share.call(self, request), { sent: 3, unsent: { chats: [], contacts: [] } }, 'as its box found it')
  Object.assign(self, { sharedPost: null }); await assert.rejects(share.call(self, request), (error: Error) => error.message === '현재 게시물을 찾을 수 없어요.')
})

// ④ · ⑦ (review 12-26 06:53, the three apps alike)
test('«구독» on the card opens the card where it stands; only the popup goes on to the post\'s own screen', () => {
  const card = readFileSync('src/renderer/src/history/post-card.tsx', 'utf8'), body = card.slice(card.indexOf('export function PostCardBody')), popup = card.slice(card.indexOf('function JoinBox'), card.indexOf('const LockMark'))
  assert.match(body, /async function ask\(\): Promise<void> \{ setBusy\(true\); await join\(accountUid, card, true\); setBusy\(false\) \}/)
  assert.match(popup, /if \(standing === 'subscriber' && !done\.current\) \{ done\.current = true; close\(\); void openPost\(accountUid, card\) \}/)
  assert.match(card, /if \(result === 'joined' && inPlace\) controller\.toast\(tr\('구독했어요'\)\)/)
})

test('where it could not go stays chosen in the box, and the next press is another operation', async () => {
  const { self } = account({ isPublic: false, fields: photo, answers: [['c2', { card }]] })
  assert.deepEqual(await share.call(self, request), { sent: 1, unsent: { chats: ['c1'], contacts: ['u3'] } })
  const box = readFileSync('src/renderer/src/boxes/channel-forward-box.tsx', 'utf8')
  assert.match(box, /if \(left\) \{\n\s*sending\.current = false; setOperationId\(crypto\.randomUUID\(\)\); setQuery\(''\); setPicked\(null\); setSelected\(result\.unsent\.chats\)/)
})
