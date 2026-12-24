import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { ChannelInquiries, inquiryReadTarget } from '../../src/main/accounts/channel-inquiries'
import { EntryWait, type WaitingHistory } from '../../src/main/accounts/entry-wait'
import { HistoryReader } from '../../src/main/accounts/history-reader'
import type { FirestoreReader, ReadCredentials, WatchEvents } from '../../src/main/network/firestore-rpc'
import { documents, type FirestoreDocument, type ReadDialog, type WireObject } from '../../src/main/network/firestore-values'
import type { ReadCursor } from '../../src/shared/read-receipts'

// Review 21:2x (reports/desktop/2026-11-17-open-items.md, ≈12-31): self-review 18 F2 · self-review 17 F-A.
const settle = async () => { for (let turn = 0; turn < 12; turn++) await new Promise(resolve => setImmediate(resolve)) }
const inquiryId = 'ch-a_me', room = `${documents}/channelInquiries/${inquiryId}`
const base = 1_790_000_000
const name = (n: number) => `m${String(n).padStart(4, '0')}`
const place = (n: number): ReadCursor => ({ at: (base + n) * 1000, id: name(n) })
const message = (n: number, owner: boolean): FirestoreDocument => ({
  name: `${room}/messages/${name(n)}`, updateTime: { seconds: String(base + n), nanos: 0 }, createTime: { seconds: String(base + n), nanos: 0 },
  fields: { senderId: { stringValue: owner ? 'owner1' : 'me' }, senderType: { stringValue: owner ? 'owner' : 'subscriber' }, type: { stringValue: 'text' },
    text: { stringValue: `글 ${n}` }, createdAt: { timestampValue: { seconds: String(base + n), nanos: 0 } } } } as unknown as FirestoreDocument)
const roomDoc = (read: number, unread: number): FirestoreDocument => ({ name: room, updateTime: { seconds: String(base), nanos: 0 }, createTime: { seconds: String(base), nanos: 0 },
  fields: { channelOwnerId: { stringValue: 'owner1' }, subscriberId: { stringValue: 'me' }, channelId: { stringValue: 'ch-a' }, channelName: { stringValue: '채널' },
    unreadForSubscriber: { integerValue: String(unread) },
    lastReadAt: { mapValue: { fields: { me: { timestampValue: { seconds: String(base + read), nanos: 0 } } } } },
    lastReadMessageId: { mapValue: { fields: { me: { stringValue: name(read) } } } } } } as unknown as FirestoreDocument)

// markMorseInquiryRead answered here: each read sent waits for `answer(true)` (the server took it) or `answer(false)`.
type Call = { id: string; answer: (ok: boolean) => void }
const calls: Call[] = []
const realFetch = globalThis.fetch
globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
  if (!String(url).endsWith('/markMorseInquiryRead')) return new Response(JSON.stringify({ result: {} }))
  const id = (JSON.parse(String(init!.body)) as { data: { messageId: string } }).data.messageId
  return new Promise<Response>(done => { calls.push({ id, answer: ok => done(ok ? new Response(JSON.stringify({ result: {} })) : new Response('busy', { status: 503 })) }) })
}) as typeof fetch
after(() => { globalThis.fetch = realFetch })

type Watch = { target: { query?: { parent?: string } }; events: WatchEvents }
function rig(read: number, unread: number) {
  calls.length = 0
  const all = Array.from({ length: 600 }, (_, index) => message(index + 1, (index + 1) % 2 === 1))
  const watches: Watch[] = []
  const credentials = { signal: new AbortController().signal, authorize: async () => ({ idToken: 'token', appCheckToken: 'check' }) } as unknown as ReadCredentials
  const reader = {
    getDocument: async () => roomDoc(read, unread),
    watch: (target: Watch['target'], _signal: AbortSignal, events: WatchEvents) => { watches.push({ target, events }); return () => {} },
    query: async (_parent: string, _query: WireObject) => [],
  }
  const inquiries = new ChannelInquiries('me', credentials, () => {}, () => ({ authorName: '나', authorPhotoURL: null }), () => true, () => {},
    async () => {}, async () => {})
  ;(inquiries as unknown as { reader: unknown }).reader = reader
  const thread = { requestId: '3f2504e0-4f89-41d3-9a0c-0305e82c3301', inquiryId }
  // The live page: the newest 300 up to message `last` (a page without a message: it was deleted, or the window read elsewhere).
  const page = async (last: number) => {
    watches.filter(watch => watch.target.query?.parent === room).at(-1)!.events.snapshot(new Map(all.slice(last - 300, last).map(doc => [doc.name, doc]))); await settle()
  }
  const open = async () => { inquiries.openThread(thread); await settle(); await page(500) }
  const view = async (seenId: string | null, atBottom: boolean) => { inquiries.readView(thread, { seenId, atBottom }); await settle() }
  const answer = async (ok: boolean) => { calls.at(-1)!.answer(ok); await settle() }
  return { inquiries, open, page, view, answer }
}

// Self-review 18 F2: the read sent here was held as an id and kept older reads out only while its row was in the window.
// tdesktop keeps it as a place: nothing at or before the read sent goes (Histories::readInboxTill, data_histories.cpp:286-289
// `sentReadTill >= tillId`), and the read position only moves forward (History::setInboxReadTill, history.cpp:3816-3827).
test('SR18 F2 a read is not sent behind the one sent here, its row in the window or not', () => {
  const rows = [message(10, true), message(12, true)]
  assert.equal(inquiryReadTarget(rows, 'me', { seenId: name(10), atBottom: false }, place(11), null), null, 'behind m0011, which left the window')
  assert.equal(inquiryReadTarget(rows, 'me', { seenId: name(12), atBottom: false }, place(11), null)?.id, name(12), 'after it')
  assert.equal(inquiryReadTarget(rows, 'me', { seenId: null, atBottom: true }, place(12), null), null, 'the one sent')
  assert.deepEqual(inquiryReadTarget(rows, 'me', { seenId: name(12), atBottom: false }, null, null), place(12), 'the read goes to its place')
})

test('SR18 F2 ① the read on its way left the window: once the server takes it, nothing behind it is sent', async () => {
  const r = rig(498, 1)
  await r.open()
  await r.view(null, true)
  assert.deepEqual(calls.map(call => call.id), ['m0500'], 'the end read: on its way')
  await r.page(499)
  await r.view(name(499), false)
  await r.answer(true)
  assert.deepEqual(calls.map(call => call.id), ['m0500'], 'm0499 is behind the read taken')
})

test('SR18 F2 ② the read taken left the window: a later look further up sends nothing', async () => {
  const r = rig(498, 1)
  await r.open()
  await r.view(null, true)
  await r.answer(true)
  assert.deepEqual(calls.map(call => call.id), ['m0500'])
  await r.page(499)
  await r.view(name(499), false)
  assert.deepEqual(calls.map(call => call.id), ['m0500'], 'm0499 is behind the read taken')
})

test('SR18 F2 ③ nothing at or before the read on its way is decided; one after it still is (D-1)', async () => {
  const r = rig(498, 1)
  await r.open()
  await r.view(null, true)
  await r.view(name(499), false)
  const inner = (r.inquiries as unknown as { thread: { decided?: ReadCursor } }).thread
  assert.equal(inner.decided, undefined, 'm0499 is before m0500 on its way: not decided')
  await r.answer(false)
  assert.deepEqual(calls.map(call => call.id), ['m0500'], 'the failed read leaves nothing behind it to send')
  await r.view(null, true)
  assert.deepEqual(calls.map(call => call.id), ['m0500', 'm0500'], 'a new look sends again')
  await r.page(501)
  assert.equal(inner.decided?.id, 'm0501', 'after the one on its way: decided')
  await r.answer(true)
  assert.deepEqual(calls.map(call => call.id), ['m0500', 'm0500', 'm0501'], 'and sent when that one ends')
})

// Self-review 17 F-A: a wait's late jump W, cut by something else (↓, the listen starting again), stayed the wait's
// «jumping» until its own read ended. A jump P the person opened meanwhile was then cut by their next scroll or send, as if
// it were W. tdesktop holds one jump request and answers only that one (_delayedShowAtRequest, history_widget.cpp:5224-5228 ·
// :5276; messagesReceived / messagesFailed match the request id, :4804 · :4823 · :4897): the wait lets go its own jump only.
test('SR17 F-A the person\'s scroll lets go only the wait\'s own jump, not one the person opened after it', async () => {
  const chatId = 'chat1', me = 'me', peer = 'peer'
  const dialog = { summary: { id: chatId, version: '1:0', kind: 'direct', title: 'peer', participantUids: [me, peer], preview: '', unreadCount: 1, markedUnread: false,
    readPositions: {}, readSync: { status: 'ready' }, pinned: false, pinVersion: '', muted: false, archived: false, top: null },
    cutoff: null, participantNames: { [me]: 'me', [peer]: 'peer' }, accountUid: me } as unknown as ReadDialog
  const doc = (index: number): FirestoreDocument => ({ name: `${documents}/chats/${chatId}/messages/m${index}`, updateTime: { seconds: '1', nanos: 0 },
    fields: { createdAt: { timestampValue: { seconds: String(1_750_000_000 + index), nanos: 0 } }, senderId: { stringValue: peer }, text: { stringValue: `m${index}` }, type: { stringValue: 'text' }, status: { stringValue: 'sent' } } } as unknown as FirestoreDocument)
  const held: Array<() => void> = []
  let holding = false, listen: WatchEvents | null = null
  const reader = {
    watch: (_target: unknown, _signal: AbortSignal, events: WatchEvents) => { listen = events; queueMicrotask(() => { events.snapshot(new Map()); events.state('ready') }); return () => {} },
    // Held: a jump's reads around its message (not the read of where one message is, by its name). m1–m3, each side of the
    // cursor as the query asks (older: at or before it, newest first; newer: after it, oldest first).
    query: async (_parent: string, query: { where?: { fieldFilter?: { field?: { fieldPath?: string } } }; orderBy?: [{ direction: string }];
      startAt?: { before: boolean; values: [unknown, { referenceValue: string }] } }) => {
      if (holding && query.where?.fieldFilter?.field?.fieldPath !== '__name__') await new Promise<void>(done => { held.push(done) })
      const at = query.startAt ? Number(query.startAt.values[1].referenceValue.split('/m').pop()) : null
      if (at === null) return [doc(3), doc(2), doc(1)]
      return query.orderBy?.[0].direction === 'ASCENDING' ? [1, 2, 3].filter(n => n > at).map(doc)
        : [3, 2, 1].filter(n => query.startAt!.before ? n <= at : n < at).map(doc)
    }
  } as unknown as FirestoreReader
  const history = new HistoryReader(dialog, reader, () => {}, (() => { let revision = 0; return () => ++revision })())
  history.start(); await settle()
  const waits = new EntryWait(() => history as unknown as WaitingHistory)
  holding = true
  waits.arm(history as unknown as WaitingHistory, 'm3')
  listen!.state('ready') // live again: the wait goes to its message
  await settle()
  assert.equal(held.length, 2, 'the wait\'s jump W: reading around m3')
  history.latest(); await settle()
  const mine = history.jump({ seconds: 1_750_000_002, nanoseconds: 0, id: 'm2' })
  await settle()
  assert.equal(held.length, 4, 'the person\'s jump P: reading around m2')
  waits.drop(history as unknown as WaitingHistory)
  holding = false
  for (const done of held.splice(0)) done()
  const result = await mine
  assert.equal(result.focusMessageId, 'm2', 'P goes to its message')
})

test('SR17 F-A the wait\'s own jump is still let go by the person\'s move, once', async () => {
  const at = { seconds: 1, nanoseconds: 0, id: 'first-unread' }
  const letGo: number[] = []
  let release: () => void = () => {}
  const history = { moves: 0, nextLive: () => new Promise<void>(done => { release = done }), idle: async () => {},
    messageTarget: async () => at, unreadTarget: async () => at, unreadWaiting: () => {},
    jump() { this.moves += 1; return new Promise(() => {}) }, letEntryGo: (jump: number) => { letGo.push(jump) } }
  const waits = new EntryWait(() => history as unknown as WaitingHistory)
  waits.arm(history as unknown as WaitingHistory, 'first-unread')
  release(); await settle()
  assert.equal(history.moves, 1, 'on its way')
  history.moves = 5 // the window moved meanwhile (↓, a page read)
  waits.drop(history as unknown as WaitingHistory)
  waits.drop(history as unknown as WaitingHistory)
  assert.deepEqual(letGo, [1], 'its own jump, named by the move it made, once')
})
