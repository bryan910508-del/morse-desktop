import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ChannelInquiries } from '../../src/main/accounts/channel-inquiries'
import { HeldMessages } from '../../src/main/accounts/held-messages'
import { InquiryRows } from '../../src/main/accounts/inquiry-rows'
import { forwardOriginsGone } from '../../src/main/messaging/outbox'
import { FirestoreReader, type ReadCredentials, type WatchEvents } from '../../src/main/network/firestore-rpc'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'
import { readCursor } from '../../src/shared/read-receipts'
import { inquiryChatMessage, inquiryQueueChatId, inquiryReadMark, type InquiryMessageItem } from '../../src/shared/channel-inquiries'
import { positionAt } from '../../src/shared/model'
import { FakeFirestore, later, openAccount } from './fake-firestore'

// #626 (contracts/626-inquiry-block.md §4-6…10, §11 ㉢ ㉤): what a channel takes no more of is kept for its sender alone, in
// channelInquiries/{i}/senderOnly. The person who wrote it sees a message that was sent — one check, whatever is read after it.
const credentials: ReadCredentials = { signal: new AbortController().signal, authorize: () => new Promise(() => {}) }
const inquiryId = 'ch-a_me', room = `${documents}/channelInquiries/${inquiryId}`, base = 1_790_000_000
const fields = (n: number, sender: string, more: Record<string, unknown>): Record<string, unknown> => ({ senderId: { stringValue: sender }, senderType: { stringValue: sender === 'me' ? 'subscriber' : 'owner' },
  type: { stringValue: 'text' }, text: { stringValue: `글 ${n}` }, createdAt: { timestampValue: { seconds: String(base + n), nanos: 0 } }, ...more })
const doc = (name: string, values: Record<string, unknown>): FirestoreDocument => ({ name, updateTime: { seconds: String(base), nanos: 0 }, createTime: { seconds: String(base), nanos: 0 }, fields: values } as unknown as FirestoreDocument)
const message = (n: number, sender = n % 2 ? 'owner1' : 'me', id = `m${n}`): FirestoreDocument => doc(`${room}/messages/${id}`, fields(n, sender, {}))
const kept = (n: number, id = `h${n}`, more: Record<string, unknown> = {}, inquiry = inquiryId, sender = 'me'): FirestoreDocument => doc(`${documents}/channelInquiries/${inquiry}/senderOnly/${id}`, fields(n, sender, more))
const roomDoc = (id = inquiryId, more: Record<string, unknown> = {}): FirestoreDocument => doc(`${documents}/channelInquiries/${id}`, { channelOwnerId: { stringValue: 'owner1' }, subscriberId: { stringValue: 'me' },
  channelId: { stringValue: id.split('_')[0]! }, channelName: { stringValue: `채널 ${id}` }, unreadForSubscriber: { integerValue: '0' }, ...more })
const settle = async (): Promise<void> => { for (let turn = 0; turn < 12; turn++) await new Promise(resolve => setImmediate(resolve)) }
const rows = (...docs: FirestoreDocument[]): Map<string, FirestoreDocument> => new Map(docs.map(one => [one.name, one]))

function listen(changed: (ids: string[]) => void = () => {}) {
  let events: WatchEvents
  const held = new HeldMessages('me', credentials, () => {}, changed, Date.now, () => ({ watch: (_target: never, _signal: never, given: WatchEvents) => { events = given; return () => {} }, close: () => {} }) as never)
  held.resume()
  return { held, say: (...docs: FirestoreDocument[]) => events.snapshot(rows(...docs)) }
}
function open() {
  const watches: { target: { query?: { parent?: string } }; events: WatchEvents }[] = [], writes: string[] = [], pins: string[] = []
  const reader = { getDocument: async () => roomDoc(), query: async () => [], close: () => {},
    watch: (target: { query?: { parent?: string } }, _signal: AbortSignal, events: WatchEvents) => { watches.push({ target, events }); return () => {} },
    deleteInquiryMessage: async (_id: string, message: string) => { writes.push(`delete ${message}`) }, deleteHeld: async (chat: string, message: string) => { writes.push(`delete held ${chat}/${message}`) },
    editInquiryMessage: async (_id: string, message: string, text: string, _signal: unknown, own?: boolean) => { writes.push(`edit${own ? ' held' : ''} ${message} ${text}`) },
    setInquiryPinnedForAll: async (_id: string, message: string, on: boolean) => { writes.push(`pin ${message} ${on}`) } }
  const reads: string[] = []
  const inquiries = new ChannelInquiries('me', credentials, () => {}, () => ({ authorName: '나', authorPhotoURL: null }), () => true, () => {}, async () => {}, async () => {})
  const inner = inquiries as unknown as { reader: unknown; sendRead: (state: unknown, target: { id: string }) => void }
  inner.reader = reader; inner.sendRead = (_state, target) => { reads.push(target.id) }
  const live = listen(ids => { if (ids.includes(inquiryQueueChatId(inquiryId))) inquiries.heldChanged(inquiryId) })
  inquiries.held = id => live.held.room(inquiryQueueChatId(id))
  inquiries.pinsHere = { read: async () => [...pins], set: async (_id, message, on) => { if (on) pins.push(message); else pins.splice(pins.indexOf(message), 1) } }
  const request = { requestId: '3f2504e0-4f89-41d3-9a0c-0305e82c3301', inquiryId }
  inquiries.openThread(request)
  const page = (...docs: FirestoreDocument[]): void => watches.find(one => one.target.query?.parent === room)!.events.snapshot(rows(...docs))
  const value = () => inquiries.snapshot!.thread!, ids = (): string[] => value().items.map(item => item.id)
  return { inquiries, live, request, page, value, ids, writes, reads, pins }
}

test('the one listen of the account knows an inquiry from a chat by where it is; another place is passed over', () => {
  const heard: string[][] = [], live = listen(ids => heard.push(ids))
  live.say(kept(3), kept(4, 'x', {}, inquiryId, 'you'), doc(`${documents}/elsewhere/c/senderOnly/m`, fields(5, 'me', {})), doc(`${documents}/chats/c1/senderOnly/c`, fields(6, 'me', {})))
  assert.deepEqual([...live.held.all()], [{ chatId: inquiryQueueChatId(inquiryId), id: 'h3' }, { chatId: 'c1', id: 'c' }])
  assert.equal(live.held.get(inquiryQueueChatId(inquiryId), 'h3')!.name, `${room}/messages/h3`, 'named as the room’s own')
  assert.deepEqual(live.held.of('c1').map(one => one.name), [`${documents}/chats/c1/messages/c`])
  assert.deepEqual(live.held.inquiries(), [inquiryId]); assert.equal(heard.length, 1)
})

test('it stands in the room where it was written, though the room’s messages do not have it, and goes when it is deleted', async () => {
  const r = open(); await settle()
  r.live.say(kept(3), kept(9)); r.page(message(1), message(2), message(4)); await settle()
  assert.deepEqual(r.ids(), ['m1', 'm2', 'h3', 'm4', 'h9'])
  assert.deepEqual(r.value().items.filter(item => item.held).map(item => item.id), ['h3', 'h9'])
  r.page(message(1), message(2), message(4), message(5)); await settle(); assert.deepEqual(r.ids(), ['m1', 'm2', 'h3', 'm4', 'm5', 'h9'], 'a new page of the room takes nothing of it')
  r.live.say(kept(9)); await settle(); assert.deepEqual(r.ids(), ['m1', 'm2', 'm4', 'm5', 'h9'])
  r.inquiries.close()
})

test('a room with nothing else in it shows it too', async () => {
  const r = open(); await settle(); r.live.say(kept(3)); r.page(); await settle()
  assert.deepEqual([r.value().status, r.ids()], ['ready', ['h3']]); r.inquiries.close()
})

test('㉢ one check for good: the other side reading on past it marks only the room’s own', () => {
  const item = (held: boolean): InquiryMessageItem => ({ id: 'h3', own: true, senderType: 'subscriber', kind: 'text', text: '글', label: '', createdAt: (base + 3) * 1000, edited: false, version: 'v', ...(held ? { held: true as const } : {}) })
  const read = readCursor(positionAt((base + 50) * 1000, 'm50'))
  assert.equal(inquiryReadMark(item(false), read), 'read'); assert.equal(inquiryReadMark(item(true), read), 'sent')
  assert.equal(inquiryChatMessage(item(true), inquiryId).held, true); assert.equal(inquiryChatMessage(item(false), inquiryId).held, undefined)
})

test('the room is read to a message the server has, never to one of these', async () => {
  const r = open(); await settle(); r.live.say(kept(3), kept(9)); r.page(message(1), message(2), message(5), message(7)); await settle()
  r.inquiries.readView(r.request, { seenId: 'h3', atBottom: false }); assert.deepEqual(r.reads, ['m2'], 'the one before it')
  r.inquiries.readView(r.request, { seenId: null, atBottom: true }); assert.deepEqual(r.reads, ['m2', 'm7'])
  r.inquiries.close()
})

test('㉤② the auto-delete line is drawn as one, and once it comes to the room under the same id it is the room’s', async () => {
  const notice = { isSystem: { booleanValue: true }, text: { stringValue: '__TALKY_AUTODEL__:' } }, r = open(); await settle()
  r.live.say(kept(3, 'autodel_1', notice)); r.page(message(1)); await settle()
  assert.deepEqual(r.value().items.map(item => [item.id, item.system === true]), [['m1', false], ['autodel_1', true]])
  r.page(message(1), doc(`${room}/messages/autodel_1`, fields(8, 'me', notice)), message(9)); await settle()
  assert.deepEqual(r.ids(), ['m1', 'autodel_1', 'm9']); assert.equal(r.value().items[1]!.held, undefined)
  assert.equal(r.value().items[1]!.createdAt, (base + 8) * 1000, 'where the room has it'); r.inquiries.close()
})

test('edited and deleted where it is kept; ㉤③ pinned for everyone on this device alone', async () => {
  const r = open(); await settle(); r.live.say(kept(3)); r.page(message(1), message(2)); await settle()
  await r.inquiries.edit({ ...r.request, messageId: 'h3', text: '새 글' }); await r.inquiries.edit({ ...r.request, messageId: 'm2', text: '둘' })
  await r.inquiries.setPinned({ ...r.request, messageId: 'h3', pinned: true }); assert.deepEqual([r.value().pinnedIds, r.pins], [['h3'], ['h3']])
  await r.inquiries.setPinned({ ...r.request, messageId: 'm2', pinned: true })
  await r.inquiries.setPinned({ ...r.request, messageId: 'h3', pinned: false }); assert.deepEqual([r.value().pinnedIds, r.pins], [[], []])
  await r.inquiries.remove({ ...r.request, messageId: 'h3' }); await r.inquiries.remove({ ...r.request, messageId: 'm2' })
  assert.deepEqual(r.writes, ['edit held h3 새 글', 'edit m2 둘', 'pin m2 true', `delete held ${inquiryQueueChatId(inquiryId)}/h3`, 'delete m2'])
  assert.deepEqual(r.ids(), ['m1']); r.inquiries.close()
})

test('the writes name the document it is kept in', async () => {
  const sent: string[] = [], reader = new FirestoreReader({ signal: new AbortController().signal, authorize: async () => ({ idToken: 'token', appCheckToken: 'check' }) } as never)
  ;(reader as unknown as { client: unknown }).client = { commit: (payload: { writes: { delete?: string; update?: { name: string } }[] }, _m: unknown, _o: unknown, done: (error: unknown, answer: unknown) => void) => {
    sent.push(...payload.writes.map(write => write.delete ?? write.update!.name)); done(null, { writeResults: [{}], commitTime: { seconds: '1', nanos: 0 } }); return { cancel: () => {} } } }
  const signal = new AbortController().signal
  await reader.deleteHeld(inquiryQueueChatId(inquiryId), 'h3', signal); await reader.editInquiryMessage(inquiryId, 'h3', '글', signal, true); await reader.editInquiryMessage(inquiryId, 'm2', '글', signal); await reader.deleteHeld('c1', 'c', signal)
  assert.deepEqual(sent, [`${room}/senderOnly/h3`, `${room}/senderOnly/h3`, `${room}/messages/m2`, `${documents}/chats/c1/senderOnly/c`])
})

function list(answer: (name: string) => Promise<FirestoreDocument | null>) {
  const watches: { field: string; events: WatchEvents }[] = [], asked: string[] = []
  const list = new InquiryRows('me', credentials, () => {}, () => {}), live = listen(() => list.heldChanged())
  ;(list as unknown as { reader: unknown }).reader = { getDocument: async (name: string) => { asked.push(name.split('/').at(-1)!); return answer(name) }, query: async () => [], close: () => {},
    watch: (target: unknown, _signal: AbortSignal, events: WatchEvents) => { watches.push({ field: JSON.stringify(target).includes('subscriberId') ? 'subscriber' : 'owner', events }); return () => {} } }
  list.held = { rooms: () => live.held.inquiries(), of: id => live.held.of(inquiryQueueChatId(id)) }
  list.resume()
  const say = (side: string, ...docs: FirestoreDocument[]): void => watches.find(one => one.field === side)!.events.snapshot(rows(...docs))
  return { list, live, asked, say, shown: () => list.snapshot().map(row => [row.inquiryId, row.preview, row.lastMessageAt === null ? null : row.lastMessageAt / 1000 - base]) }
}
const lined = (id: string, n: number): FirestoreDocument => roomDoc(id, { lastMessage: { stringValue: `줄 ${n}` }, lastMessageAt: { timestampValue: { seconds: String(base + n), nanos: 0 } }, lastMessageId: { stringValue: `m${n}` } })

test('a room whose first words were kept has no line on the server: it is read once by its id and stands in the list', async () => {
  const r = list(async () => roomDoc('ch-b_me'))
  r.live.say(kept(5, 'h5', {}, 'ch-b_me')); await settle(); assert.deepEqual(r.asked, [], 'the list has not said which it has')
  r.say('subscriber', lined('ch-a_me', 3)); r.say('owner'); await settle()
  assert.deepEqual(r.shown(), [['ch-b_me', '글 5', 5], ['ch-a_me', '줄 3', 3]])
  r.live.say(kept(5, 'h5', {}, 'ch-b_me'), kept(6, 'h6', {}, 'ch-b_me')); r.say('subscriber', lined('ch-a_me', 3)); await settle()
  assert.deepEqual(r.asked, ['ch-b_me'], 'once'); assert.deepEqual(r.shown()[0], ['ch-b_me', '글 6', 6]); assert.ok(r.list.room('ch-b_me'))
  r.live.say(); assert.deepEqual(r.shown(), [['ch-a_me', '줄 3', 3]], 'with nothing kept in it, it is as the server lists it'); r.list.close()
})

test('one that is gone is not listed; one that was not answered for is asked for again', async () => {
  let turn = 0
  const r = list(async name => { if (name.endsWith('ch-b_me')) return null; if (!turn++) throw new Error('offline'); return roomDoc('ch-c_me') })
  r.live.say(kept(5, 'h5', {}, 'ch-b_me'), kept(6, 'h6', {}, 'ch-c_me')); r.say('subscriber'); r.say('owner'); await settle(); assert.deepEqual(r.shown(), [])
  r.say('subscriber'); await settle(); assert.deepEqual(r.shown(), [['ch-c_me', '글 6', 6]]); assert.deepEqual(r.asked, ['ch-b_me', 'ch-c_me', 'ch-c_me']); r.list.close()
})

test('a listed room’s line is the later of the two', async () => {
  const r = list(async () => null); r.say('subscriber', lined('ch-a_me', 5)); r.say('owner')
  r.live.say(kept(3)); assert.deepEqual(r.shown(), [['ch-a_me', '줄 5', 5]]); r.live.say(kept(3), kept(8)); assert.deepEqual(r.shown(), [['ch-a_me', '글 8', 8]])
  r.say('subscriber', roomDoc('ch-a_me', { historyRevokedAt: { timestampValue: { seconds: String(base + 8), nanos: 0 } } })); assert.deepEqual(r.shown(), [['ch-a_me', '', null]], 'cleared up to there'); r.list.close()
})

test('㉤① a forward of one is not taken for a forward of something deleted', async () => {
  const asked: string[] = [], origin = { kind: 'inquiry' as const, roomId: inquiryId, messageId: 'h3' }
  assert.equal(await forwardOriginsGone([origin], async () => null, async (id, message) => { asked.push(`${id}/${message}`); return kept(3) }), false)
  assert.deepEqual(asked, [`${inquiryQueueChatId(inquiryId)}/h3`]); assert.equal(await forwardOriginsGone([origin], async () => null, async () => null), true)
})

test('in the account: what its listen says reaches the list, the open room and the device’s own pins, and one hidden here is deleted where it is kept', async () => {
  const account = await openAccount(new FakeFirestore('me', { documents: 5, current: 8, resumed: 5, push: 5, query: 5 }))
  try {
    const session = account.session as unknown as { held: { receive: (docs: FirestoreDocument[]) => void }; inquiryRows: Record<string, unknown>; channelInquiries: ChannelInquiries; hiddenMessages: { has: (chat: string, id: string) => boolean }; dropHiddenHeld: () => void; inquiryRowList: () => { inquiryId: string | null; preview: string }[]; clearsKnown: boolean; delivery: { bookmarkState: (command: unknown) => Promise<unknown> } }
    Object.assign(session.inquiryRows, { reader: { getDocument: async () => roomDoc(), close: () => {} }, running: true, answered: { subscriber: true, owner: true } }); session.clearsKnown = true
    session.held.receive([kept(5)]); await settle()
    assert.deepEqual(session.inquiryRowList().map(row => [row.inquiryId, row.preview]), [[inquiryId, '글 5']])
    assert.deepEqual(session.channelInquiries.held!(inquiryId).list().map(one => one.name), [`${room}/messages/h5`])
    const asked: unknown[] = []; session.delivery.bookmarkState = async command => { asked.push(command); return ['h5'] }
    assert.deepEqual(await session.channelInquiries.pinsHere!.read(inquiryId), ['h5']); await session.channelInquiries.pinsHere!.set(inquiryId, 'h5', true)
    assert.deepEqual(asked, [{ kind: 'bookmarks-read', chatId: inquiryQueueChatId(inquiryId), all: true }, { kind: 'bookmark-set', chatId: inquiryQueueChatId(inquiryId), messageId: 'h5', on: true, all: true }], 'beside a chat’s, under the room’s client id')
    session.hiddenMessages.has = (chat, id) => chat === inquiryQueueChatId(inquiryId) && id === 'h5'; session.dropHiddenHeld()
    for (let left = 40; left && !account.server.commits.length; left--) await later(10)
    assert.ok(JSON.stringify(account.server.commits).includes(`${room}/senderOnly/h5`)); assert.deepEqual(session.inquiryRowList()[0]?.preview ?? '', '', 'nor is it the line')
  } finally { await account.close() }
})
