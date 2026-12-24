import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ChannelInquiries } from '../../src/main/accounts/channel-inquiries'
import { EntryWait, type WaitingHistory } from '../../src/main/accounts/entry-wait'
import { HistoryReader } from '../../src/main/accounts/history-reader'
import type { FirestoreReader, ReadCredentials, WatchEvents } from '../../src/main/network/firestore-rpc'
import { documents, ReadFailure, type FirestoreDocument, type ReadDialog } from '../../src/main/network/firestore-values'
import type { HistorySnapshot, MessagePosition } from '../../src/shared/model'

// Review 21:5x (self-review 16 F6 · F4).
const settle = async () => { for (let turn = 0; turn < 12; turn++) await new Promise(resolve => setImmediate(resolve)) }
const inquiryId = 'ch-a_me', room = `${documents}/channelInquiries/${inquiryId}`, base = 1_790_000_000
const roomDoc = (): FirestoreDocument => ({ name: room, updateTime: { seconds: String(base), nanos: 0 }, createTime: { seconds: String(base), nanos: 0 },
  fields: { channelOwnerId: { stringValue: 'owner1' }, subscriberId: { stringValue: 'me' }, channelId: { stringValue: 'ch-a' }, channelName: { stringValue: '채널' },
    unreadForSubscriber: { integerValue: '0' } } } as unknown as FirestoreDocument)
type Watch = { target: { query?: { parent?: string }; documents?: { documents: string[] } }; events: WatchEvents; stopped: boolean }
function rooms(answer: () => Promise<FirestoreDocument | null>) {
  const watches: Watch[] = []
  const reader = {
    getDocument: () => answer(),
    watch: (target: Watch['target'], _signal: AbortSignal, events: WatchEvents) => { const watch = { target, events, stopped: false }; watches.push(watch); return () => { watch.stopped = true } },
    query: async () => [],
  }
  const credentials: ReadCredentials = { signal: new AbortController().signal, authorize: async () => { throw new Error('offline') } }
  const inquiries = new ChannelInquiries('me', credentials, () => {}, () => ({ authorName: '나', authorPhotoURL: null }), () => true, () => {},
    async () => {}, async () => {}, undefined, undefined, () => false, () => null)
  ;(inquiries as unknown as { reader: unknown }).reader = reader
  const live = () => ({ tails: watches.filter(watch => watch.target.query?.parent === room && !watch.stopped).length,
    rooms: watches.filter(watch => watch.target.documents?.documents[0] === room && !watch.stopped).length })
  return { inquiries, live, thread: { requestId: '3f2504e0-4f89-41d3-9a0c-0305e82c3301', inquiryId } }
}

// ① F6: a lock and an unlock while the room's start waited for its document started a second; both went on, the first one's
// history writing its rows over the second's and its watches never stopped.
test('① a start overtaken by a later one (a lock and an unlock meanwhile) ends; one history, one room watch', async () => {
  let first: (doc: FirestoreDocument) => void = () => {}
  let calls = 0
  const r = rooms(() => ++calls === 1 ? new Promise<FirestoreDocument | null>(done => { first = done }) : Promise.resolve(roomDoc()))
  r.inquiries.openThread(r.thread); await settle()
  r.inquiries.setLocked(true); r.inquiries.setLocked(false); await settle()
  assert.deepEqual(r.live(), { tails: 1, rooms: 1 }, 'the unlock\'s start listens')
  first(roomDoc()); await settle()
  assert.deepEqual(r.live(), { tails: 1, rooms: 1 }, 'the earlier start, answered late, does not listen too')
})

test('① a start lets go of what an earlier one left listening', async () => {
  const r = rooms(async () => roomDoc())
  r.inquiries.openThread(r.thread); await settle()
  const state = (r.inquiries as unknown as { thread: unknown }).thread
  await (r.inquiries as unknown as { startThread: (state: unknown) => Promise<void> }).startThread(state); await settle()
  assert.deepEqual(r.live(), { tails: 1, rooms: 1 })
})

// Self-review 17 F-C: the earlier start's read refused after the later one opened the room — its notice is not put over it.
test('① an earlier start whose read fails after a later one opened the room says nothing', async () => {
  let fail: (error: Error) => void = () => {}
  let calls = 0
  const r = rooms(() => ++calls === 1 ? new Promise<FirestoreDocument | null>((_done, reject) => { fail = reject }) : Promise.resolve(roomDoc()))
  r.inquiries.openThread(r.thread); await settle()
  r.inquiries.setLocked(true); r.inquiries.setLocked(false); await settle()
  fail(new ReadFailure('permission')); await settle()
  assert.notEqual((r.inquiries.snapshot!.thread! as unknown as { status: string }).status, 'error')
  assert.deepEqual(r.live(), { tails: 1, rooms: 1 })
})

// ② F4: the wait's late jump was already on its way (the wait no longer held) when the person scrolled or sent; nothing
// cut it and it took the room to the first unread after them. ↓ cut it (latest → cancelPage); now their release does too.
test('② the person\'s release while the wait\'s jump is on its way lets that jump go', async () => {
  let release: () => void = () => {}
  let letGo = 0, jumped = 0
  const at: MessagePosition = { seconds: 1, nanoseconds: 0, id: 'first-unread' }
  const history = { moves: 0, nextLive: () => new Promise<void>(done => { release = done }), idle: async () => {},
    messageTarget: async () => null, unreadTarget: async () => at, unreadWaiting: () => {},
    jump: () => { jumped += 1; return new Promise<HistorySnapshot>(() => {}) }, letEntryGo: () => { letGo += 1 } }
  const waits = new EntryWait(() => history as unknown as WaitingHistory)
  waits.armUnread(history as unknown as WaitingHistory, { at: 1000, id: 'read' }, 'me')
  release(); await settle()
  assert.equal(jumped, 1, 'on its way')
  waits.drop(history as unknown as WaitingHistory)
  assert.equal(letGo, 1, 'cut')
  waits.drop(history as unknown as WaitingHistory)
  assert.equal(letGo, 1, 'once')
})

test('② a jump let go ends with nothing put in; a page read up or down is not cut by it', async () => {
  const chatId = 'chat1', me = 'me', peer = 'peer'
  const dialog = { summary: { id: chatId, version: '1:0', kind: 'direct', title: 'peer', participantUids: [me, peer], preview: '', unreadCount: 1, markedUnread: false,
    readPositions: {}, readSync: { status: 'ready' }, pinned: false, pinVersion: '', muted: false, archived: false, top: null },
    cutoff: null, participantNames: { [me]: 'me', [peer]: 'peer' }, accountUid: me } as unknown as ReadDialog
  const doc = (index: number): FirestoreDocument => ({ name: `${documents}/chats/${chatId}/messages/m${index}`, updateTime: { seconds: '1', nanos: 0 },
    fields: { createdAt: { timestampValue: { seconds: String(1_750_000_000 + index), nanos: 0 } }, senderId: { stringValue: peer }, text: { stringValue: `m${index}` }, type: { stringValue: 'text' }, status: { stringValue: 'sent' } } } as unknown as FirestoreDocument)
  let open: () => void = () => {}
  const gate = new Promise<void>(done => { open = done })
  const reader = {
    watch: (_target: unknown, _signal: AbortSignal, events: WatchEvents) => { queueMicrotask(() => { events.snapshot(new Map()); events.state('ready') }); return () => {} },
    query: async () => { await gate; return [doc(3), doc(2), doc(1)] }
  } as unknown as FirestoreReader
  const published: HistorySnapshot[] = []
  let revision = 0
  const history = new HistoryReader(dialog, reader, snapshot => published.push(snapshot), () => ++revision)
  history.start(); await settle()
  history.letEntryGo(history.moves)
  assert.equal(history.moves, 0, 'nothing on its way: no move')
  const moves = history.moves
  const jump = history.jump({ seconds: 1_750_000_003, nanoseconds: 0, id: 'm3' }, 'unread')
  history.letEntryGo(history.moves) // the move the jump made names it (self-review 17 F-A)
  open()
  const result = await jump
  assert.equal(history.moves, moves + 2, 'the jump and its letting go')
  assert.equal(result.focusMessageId, undefined, 'nothing put in')
  assert.ok(!published.some(snapshot => snapshot.focusMessageId === 'm3'), 'the room did not move')
})

// Self-review 17 F-B: a page read up or down on its way (paging, no jump) is not what the let-go cuts.
test('② a page read up or down is not cut by a let-go', () => {
  const reader = { watch: () => () => {}, query: async () => [] } as unknown as FirestoreReader
  const history = new HistoryReader({ summary: { id: 'c', participantUids: ['me'], readPositions: {} }, cutoff: null, participantNames: {}, accountUid: 'me' } as unknown as ReadDialog,
    reader, () => {}, () => 1)
  const inner = history as unknown as { paging: Promise<unknown> | null; jumpTask: { task: Promise<unknown>; move: number } | null }
  inner.paging = new Promise(() => {}); inner.jumpTask = null
  history.letEntryGo(history.moves)
  assert.equal(history.moves, 0)
  assert.notEqual(inner.paging, null, 'the page goes on')
})
