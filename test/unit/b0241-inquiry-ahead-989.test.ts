import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ChannelInquiries } from '../../src/main/accounts/channel-inquiries'
import type { ReadCredentials, WatchEvents } from '../../src/main/network/firestore-rpc'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'

// #989: a channel's inquiry room is the same — what came to it while it was closed was read only once it was opened. The
// list names each room's newest message; the room's messages are read then, onto what is kept of it.
const credentials: ReadCredentials = { signal: new AbortController().signal, authorize: () => new Promise(() => {}) }
const inquiryId = 'ch-a_me', room = `${documents}/channelInquiries/${inquiryId}`, base = 1_790_000_000
const named = (n: number): string => `m${String(n).padStart(4, '0')}`
const message = (n: number): FirestoreDocument => ({ name: `${room}/messages/${named(n)}`, updateTime: { seconds: String(base + n), nanos: 0 }, createTime: { seconds: String(base + n), nanos: 0 },
  fields: { senderId: { stringValue: 'owner1' }, senderType: { stringValue: 'owner' }, type: { stringValue: 'text' }, text: { stringValue: `글 ${n}` }, createdAt: { timestampValue: { seconds: String(base + n), nanos: 0 } } } } as unknown as FirestoreDocument)
const roomDoc = (last: number, unread = 0): FirestoreDocument => ({ name: room, updateTime: { seconds: String(base + last), nanos: 0 }, createTime: { seconds: String(base), nanos: 0 },
  fields: { channelOwnerId: { stringValue: 'owner1' }, subscriberId: { stringValue: 'me' }, channelId: { stringValue: 'ch-a' }, channelName: { stringValue: '채널' },
    lastMessageAt: { timestampValue: { seconds: String(base + last), nanos: 0 } }, lastMessageId: { stringValue: named(last) }, unreadForSubscriber: { integerValue: String(unread) } } } as unknown as FirestoreDocument)
const rows = (...of: number[]) => new Map(of.map(message).map(doc => [doc.name, doc]))
const thread = (n: number) => ({ requestId: `3f2504e0-4f89-41d3-9a0c-0305e82c33${String(n).padStart(2, '0')}`, inquiryId })
type Watch = { target: { query?: { parent?: string } }; events: WatchEvents; resume?: { token: unknown; documents: Map<string, unknown> }; stopped: boolean }
function rig() {
  const watches: Watch[] = [], calls: string[] = [], state = { listed: roomDoc(3), inWindow: true }
  const reader = { getDocument: async () => { await new Promise(() => {}); return null }, query: async () => [], close: () => {},
    deleteInquiryMessage: async () => { calls.push('delete') }, commit: () => { calls.push('commit') },
    watch: (target: Watch['target'], _signal: AbortSignal, events: WatchEvents, _max: number, _bytes?: number, resume?: Watch['resume']) => {
      const watch: Watch = { target, events, resume, stopped: false }; watches.push(watch); return () => { watch.stopped = true } } }
  const inquiries = new ChannelInquiries('me', credentials, () => {}, () => ({ authorName: '나', authorPhotoURL: null }), () => true, () => {},
    async () => {}, async () => {}, () => false, async () => 'unconfirmed', () => false, () => state.listed)
  ;(inquiries as unknown as { reader: unknown }).reader = reader
  inquiries.inWindow = () => state.inWindow
  const answer = (watch: Watch, page: Map<string, FirestoreDocument>, token: string): void => { watch.events.snapshot(page, { seconds: String(base + 1000), nanos: 0 } as never); watch.events.state('ready'); watch.events.resumeToken!(token as never) }
  const settle = async () => { for (let turn = 0; turn < 12; turn++) await new Promise(resolve => setImmediate(resolve)) }
  const lists = (last: number, unread = 1) => { state.listed = roomDoc(last, unread); inquiries.roomsListed([state.listed]) }
  return { inquiries, state, calls, answer, settle, lists, tails: () => watches.filter(watch => watch.target.query?.parent === room),
    items: () => (inquiries.snapshot?.thread?.items ?? []).map(item => item.id) }
}

test('#989 an inquiry room closed and opened again after a message came is drawn with it at once', async () => {
  const { inquiries, tails, answer, settle, lists, items, calls } = rig()
  inquiries.openThread(thread(1)); await settle()
  // Kept from the list's copy and its page.
  ;(inquiries as unknown as { keepRoom(id: string, kept: unknown): void }).keepRoom(inquiryId, { documents: [message(3), message(2), message(1)], token: 't1', room: roomDoc(3) })
  inquiries.closeThread(); const before = tails().length
  lists(5, 2); await settle()
  const read = tails()[before]!
  assert.ok(read, 'its messages are read as the list tells of them'); assert.equal(read.resume?.token, 't1', 'onto what is kept')
  answer(read, rows(1, 2, 3, 4, 5), 't2'); await settle()
  assert.ok(read.stopped, 'and the listen ends')
  inquiries.openThread(thread(2))
  assert.deepEqual(items(), [1, 2, 3, 4, 5].map(named)); assert.equal(tails().at(-1)!.resume?.token, 't2')
  assert.deepEqual(calls, [], 'nothing is marked')
  inquiries.close()
})

test('#989 an inquiry room not opened in this run is drawn at once too; nothing is read under the lock, for another account, or of the open room', async () => {
  const { inquiries, state, tails, answer, settle, lists, items } = rig()
  state.inWindow = false; lists(4); await settle(); assert.equal(tails().length, 0)
  state.inWindow = true; inquiries.setLocked(true); lists(4); await settle(); assert.equal(tails().length, 0)
  inquiries.setLocked(false); lists(4, 0); await settle(); assert.equal(tails().length, 0, 'a room with nothing unread that was never opened is left')
  lists(4); await settle(); assert.equal(tails().length, 1)
  answer(tails()[0]!, rows(1, 2, 3, 4), 't1'); await settle()
  lists(4); await settle(); assert.equal(tails().length, 1, 'the same line is not read twice')
  inquiries.openThread(thread(1)); assert.deepEqual(items(), [1, 2, 3, 4].map(named))
  const open = tails().length
  lists(5); await settle(); assert.equal(tails().length, open, 'the open room has its own listen')
  inquiries.close()
})
