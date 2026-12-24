import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { ChannelInquiries } from '../../src/main/accounts/channel-inquiries'
import type { ReadCredentials, WatchEvents } from '../../src/main/network/firestore-rpc'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'

// #479 (12-21, reports/desktop/2026-12-21-479-inquiry-room.md): an inquiry room waited for its room document from the server
// before it listened to its messages (two round trips one after the other), and closing it dropped everything. tdesktop draws a
// thread it holds in the frame it opens (history_widget.cpp:3839-3842 isReadyFor → historyLoaded; Data::Session keeps each History,
// data_histories.cpp:164-170) — the chat rooms here do the same with KeptHistories (the page and its resume token, B87).
const credentials: ReadCredentials = { signal: new AbortController().signal, authorize: () => new Promise(() => {}) }
const inquiryId = 'ch-a_me', room = `${documents}/channelInquiries/${inquiryId}`
const base = 1_790_000_000
const message = (n: number): FirestoreDocument => ({
  name: `${room}/messages/m${String(n).padStart(4, '0')}`, updateTime: { seconds: String(base + n), nanos: 0 }, createTime: { seconds: String(base + n), nanos: 0 },
  fields: { senderId: { stringValue: n % 2 ? 'owner1' : 'me' }, senderType: { stringValue: n % 2 ? 'owner' : 'subscriber' }, type: { stringValue: 'text' },
    text: { stringValue: `글 ${n}` }, createdAt: { timestampValue: { seconds: String(base + n), nanos: 0 } } } } as unknown as FirestoreDocument)
const roomDoc: FirestoreDocument = { name: room, updateTime: { seconds: String(base), nanos: 0 }, createTime: { seconds: String(base), nanos: 0 },
  fields: { channelOwnerId: { stringValue: 'owner1' }, subscriberId: { stringValue: 'me' }, channelId: { stringValue: 'ch-a' }, channelName: { stringValue: '채널' },
    unreadForSubscriber: { integerValue: '0' } } } as unknown as FirestoreDocument
type Watch = { target: { query?: { parent?: string } }; events: WatchEvents; resume?: { token: unknown }; stopped: boolean }
function rig(options: { listed: boolean; roomRead: 'never' | 'answer' }) {
  const watches: Watch[] = []
  let roomReads = 0
  const reader = {
    getDocument: async () => { roomReads++; if (options.roomRead === 'never') await new Promise(() => {}); return roomDoc },
    watch: (target: Watch['target'], _signal: AbortSignal, events: WatchEvents, _max: number, _bytes?: number, resume?: { token: unknown }) => {
      const watch: Watch = { target, events, resume, stopped: false }; watches.push(watch); return () => { watch.stopped = true } },
    query: async () => [],
    deleteInquiryMessage: async () => {},
    close: () => {},
  }
  const inquiries = new ChannelInquiries('me', credentials, () => {}, () => ({ authorName: '나', authorPhotoURL: null }), () => true, () => {},
    async () => {}, async () => {}, () => false, async () => 'unconfirmed', () => false, () => options.listed ? roomDoc : null)
  ;(inquiries as unknown as { reader: unknown }).reader = reader
  const tails = () => watches.filter(watch => watch.target.query?.parent === room)
  const settle = async () => { for (let turn = 0; turn < 12; turn++) await new Promise(resolve => setImmediate(resolve)) }
  const value = () => inquiries.snapshot!.thread! as unknown as { status: string; entryHeld?: string; items: { id: string }[] }
  return { inquiries, tails, settle, value, roomReads: () => roomReads }
}
const thread = (n: number) => ({ requestId: `3f2504e0-4f89-41d3-9a0c-0305e82c33${String(n).padStart(2, '0')}`, inquiryId })
const page = new Map(Array.from({ length: 5 }, (_, i) => message(i + 1)).map(doc => [doc.name, doc]))

test('#479 a room starts its messages listen together with its room read — it does not wait for the read first', async () => {
  const { inquiries, tails, settle, value } = rig({ listed: false, roomRead: 'never' })
  inquiries.openThread(thread(1)); await settle()
  assert.equal(tails().length, 1, 'the messages listen started while the room read is still out')
  tails()[0].events.snapshot(page, { seconds: String(base + 10), nanos: 0 } as never); await settle()
  assert.equal(value().items.length, 0, 'nothing is drawn before the room document is known')
  inquiries.close()
})

test('#479 the rows that came before the room document are drawn as soon as it is read', async () => {
  let answer: (doc: unknown) => void = () => {}
  const { inquiries, tails, settle, value } = rig({ listed: false, roomRead: 'answer' })
  const reader = (inquiries as unknown as { reader: { getDocument: () => Promise<unknown> } }).reader
  reader.getDocument = () => new Promise(resolve => { answer = resolve })
  inquiries.openThread(thread(1)); await settle()
  tails()[0].events.snapshot(page, { seconds: String(base + 10), nanos: 0 } as never); await settle()
  answer(roomDoc); await settle()
  assert.equal(value().status, 'ready'); assert.equal(value().items.length, 5)
  inquiries.close()
})

test('#479 a room closed after its first page opens again ready at once with that page, its listen resumed from the token', async () => {
  const { inquiries, tails, settle, value } = rig({ listed: false, roomRead: 'answer' })
  inquiries.openThread(thread(1)); await settle()
  tails()[0].events.resumeToken?.('token-1' as never)
  tails()[0].events.snapshot(page, { seconds: String(base + 10), nanos: 0 } as never); await settle()
  assert.equal(value().items.length, 5)
  inquiries.closeThread()
  inquiries.openThread(thread(2))
  assert.equal(value().status, 'ready', 'drawn in the frame it opens'); assert.equal(value().items.length, 5)
  await settle()
  assert.equal(tails().at(-1)!.resume?.token, 'token-1', 'the listen asks only for what changed since')
  assert.equal(value().entryHeld, 'waiting', 'no unread entry is decided on a page that may be behind — only once the live page answers')
  inquiries.close()
})

test('#479 the lock and the account leaving the window forget the kept rooms', async () => {
  const { inquiries, tails, settle, value } = rig({ listed: false, roomRead: 'answer' })
  inquiries.openThread(thread(1)); await settle()
  tails()[0].events.resumeToken?.('token-1' as never)
  tails()[0].events.snapshot(page, { seconds: String(base + 10), nanos: 0 } as never); await settle()
  inquiries.closeThread(); inquiries.setLocked(true); inquiries.setLocked(false)
  inquiries.openThread(thread(2))
  assert.equal(value().status, 'loading')
  inquiries.close()
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session.slice(session.indexOf('  leaveWindow(): void {'), session.indexOf('\n  }\n', session.indexOf('  leaveWindow(): void {'))), /this\.channelInquiries\.forgetKept\(\)/)
})

test('#479 a room opened from what it kept and left before its listen answered keeps it again — the next open is drawn at once too', async () => {
  const { inquiries, tails, settle, value } = rig({ listed: false, roomRead: 'answer' })
  inquiries.openThread(thread(1)); await settle()
  tails()[0].events.resumeToken?.('token-1' as never)
  tails()[0].events.snapshot(page, { seconds: String(base + 10), nanos: 0 } as never); await settle()
  inquiries.closeThread()
  inquiries.openThread(thread(2)); await settle()
  assert.equal(value().status, 'ready')
  inquiries.closeThread()
  inquiries.openThread(thread(3))
  assert.equal(value().status, 'ready', 'kept again as it was (the chat rooms do the same, history-reader.ts start: this.token = kept.token)')
  assert.equal(value().items.length, 5)
  await settle()
  assert.equal(tails().at(-1)!.resume?.token, 'token-1')
  inquiries.close()
})
