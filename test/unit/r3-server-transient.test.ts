import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ChannelInquiries } from '../../src/main/accounts/channel-inquiries'
import * as entryWait from '../../src/main/accounts/entry-wait'
import { EntryWait, type WaitingHistory } from '../../src/main/accounts/entry-wait'
import type { ReadCredentials, WatchEvents } from '../../src/main/network/firestore-rpc'
import { documents, ReadFailure, type FirestoreDocument, type WireObject } from '../../src/main/network/firestore-values'
import type { HistorySnapshot, MessagePosition } from '../../src/shared/model'

// Review 23:1x (contract R3 덧 후보 · R10, reports/desktop/2026-11-17-entry-missing.md §5 F2): an unread entry's read that
// the server answered with a passing error (UNAVAILABLE · INTERNAL · RESOURCE_EXHAUSTED …) is not the network going away —
// reachability hears it as reached (firestore-rpc.ts observe), so no «network back» word ever comes, and a quiet room kept its
// hold and notice until a message or a reconnect. tdesktop resends a request the server answered with 5xx (or that failed to
// go) on its own clock, 1 s doubling, kept at 60 s past that (mtproto/mtp_instance.cpp:1466 onErrorDefault :1582-1633 →
// checkDelayedRequests :988). Desktop's own clock is R10's: 1 s doubling to 30 s, as a watch listens again
// (firestore-rpc.ts:1204). Whichever comes first now: the next live, the network back, or that time.
// The rig of inquiry-around-fail: read to m0100, 200 of the owner's unread; the newest 300 are m0201–m0500.
const credentials: ReadCredentials = { signal: new AbortController().signal, authorize: async () => { throw new Error('offline') } }
const inquiryId = 'ch-a_me', room = `${documents}/channelInquiries/${inquiryId}`
const base = 1_790_000_000
const name = (n: number) => `m${String(n).padStart(4, '0')}`
const message = (n: number, owner: boolean): FirestoreDocument => ({
  name: `${room}/messages/${name(n)}`, updateTime: { seconds: String(base + n), nanos: 0 }, createTime: { seconds: String(base + n), nanos: 0 },
  fields: { senderId: { stringValue: owner ? 'owner1' : 'me' }, senderType: { stringValue: owner ? 'owner' : 'subscriber' }, type: { stringValue: 'text' },
    text: { stringValue: `글 ${n}` }, createdAt: { timestampValue: { seconds: String(base + n), nanos: 0 } } } } as unknown as FirestoreDocument)
const roomDoc = (read: number, unread: number): FirestoreDocument => ({ name: room, updateTime: { seconds: String(base), nanos: 0 }, createTime: { seconds: String(base), nanos: 0 },
  fields: { channelOwnerId: { stringValue: 'owner1' }, subscriberId: { stringValue: 'me' }, channelId: { stringValue: 'ch-a' }, channelName: { stringValue: '채널' },
    unreadForSubscriber: { integerValue: String(unread) },
    lastReadAt: { mapValue: { fields: { me: { timestampValue: { seconds: String(base + read), nanos: 0 } } } } },
    lastReadMessageId: { mapValue: { fields: { me: { stringValue: name(read) } } } } } } as unknown as FirestoreDocument)
type Watch = { target: { query?: { parent?: string } }; events: WatchEvents; stopped: boolean }
// Read to m0100, 200 of the owner's unread; the newest 300 are m0201–m0500. `owner`: whose message n is (odd: the owner's).
function rig(owner: (n: number) => boolean = n => n % 2 === 1) {
  const all = Array.from({ length: 500 }, (_, index) => message(index + 1, owner(index + 1)))
  const watches: Watch[] = [], queries: WireObject[] = []
  let failing: Error | null = null
  const reader = {
    getDocument: async () => roomDoc(100, 200),
    watch: (target: Watch['target'], _signal: AbortSignal, events: WatchEvents) => { const watch = { target, events, stopped: false }; watches.push(watch); return () => { watch.stopped = true } },
    query: async (_parent: string, query: WireObject) => {
      queries.push(query)
      if (failing) throw failing
      const q = query as { orderBy: [{ direction: string }]; limit: { value: number }; where?: { fieldFilter: { op: string; value: { timestampValue: { seconds: string } } } };
        startAt?: { before: boolean; values: [{ timestampValue: { seconds: string } }, { referenceValue: string }] } }
      const seconds = (doc: FirestoreDocument) => Number(doc.fields.createdAt!.timestampValue!.seconds)
      const compare = (doc: FirestoreDocument, at: number, ref: string) => seconds(doc) - at || (doc.name < ref ? -1 : doc.name > ref ? 1 : 0)
      const ascending = q.orderBy[0].direction === 'ASCENDING', where = q.where?.fieldFilter
      let rows = all.filter(doc => !where || (where.op === 'GREATER_THAN' ? seconds(doc) > Number(where.value.timestampValue.seconds) : seconds(doc) >= Number(where.value.timestampValue.seconds)))
      rows = rows.sort((a, b) => compare(a, seconds(b), b.name) * (ascending ? 1 : -1))
      if (q.startAt) {
        const at = Number(q.startAt.values[0].timestampValue.seconds), ref = q.startAt.values[1].referenceValue, before = q.startAt.before
        rows = rows.filter(doc => { const ahead = compare(doc, at, ref) * (ascending ? 1 : -1); return before ? ahead >= 0 : ahead > 0 })
      }
      return rows.slice(0, q.limit.value)
    },
  }
  const sent: string[] = []
  const inquiries = new ChannelInquiries('me', credentials, () => {}, () => ({ authorName: '나', authorPhotoURL: null }), () => true, () => {},
    async request => { sent.push(request.id) }, async () => {})
  ;(inquiries as unknown as { reader: unknown }).reader = reader
  const thread = { requestId: '3f2504e0-4f89-41d3-9a0c-0305e82c3301', inquiryId }
  const tails = () => watches.filter(watch => watch.target.query?.parent === room)
  const settle = async () => { for (let turn = 0; turn < 12; turn++) await new Promise(resolve => setImmediate(resolve)) }
  const open = async () => {
    inquiries.openThread(thread)
    await settle()
    tails().at(-1)!.events.snapshot(new Map(all.slice(-300).map(doc => [doc.name, doc])))
    await settle()
  }
  // The live page is current again (the watch's state after a snapshot).
  const live = async () => { tails().at(-1)!.events.state('ready'); await settle() }
  type Shown = { entryWait?: true; entryEnd?: true; entryHeld?: string; entryFound?: { id: string; seq: number }; items: Array<{ id: string }>; newerAvailable: boolean }
  const value = () => inquiries.snapshot!.thread! as unknown as Shown
  return { all, queries, inquiries, thread, tails, open, live, settle, value, sent, fail: (error: Error | null) => { failing = error } }
}

const busy = () => new ReadFailure('network', 'UNAVAILABLE')

test('R10 clock: 1 s doubling to 30 s, as a watch listens again', () => {
  const retryDelay = (entryWait as { retryDelay?: (attempt: number) => number }).retryDelay
  assert.equal(typeof retryDelay, 'function', 'one clock')
  // Review 22:3x: the clock's cap is tdesktop's 64 s (retry-clock-64.test.ts).
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 9].map(retryDelay!), [1000, 2000, 4000, 8000, 16000, 32000, 64000, 64000])
})

test('a quiet room whose read around the server answered with a passing error reads it again on the clock', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const r = rig()
  r.fail(busy())
  await r.open()
  assert.equal(r.value().entryHeld, 'network')
  const asked = r.queries.length
  t.mock.timers.tick(999); await r.settle()
  assert.equal(r.queries.length, asked, 'not before 1 s')
  t.mock.timers.tick(1); await r.settle()
  assert.ok(r.queries.length > asked, 'read around again at 1 s, with no live and no word from the network')
  assert.equal(r.value().entryHeld, 'network', 'still answered busy: held')
  const again = r.queries.length
  t.mock.timers.tick(1999); await r.settle()
  assert.equal(r.queries.length, again, 'then 2 s')
  r.fail(null)
  t.mock.timers.tick(1); await r.settle()
  assert.deepEqual(r.value().entryFound, { id: 'm0101', seq: 1 }, 'at its first unread under its bar')
  assert.equal(r.value().entryHeld, undefined)
})

test('a refusal is not read again on the clock; a room left or locked stops its clock', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const refused = rig()
  refused.fail(new ReadFailure('permission'))
  await refused.open()
  const asked = refused.queries.length
  t.mock.timers.tick(60000); await refused.settle()
  assert.equal(refused.queries.length, asked, 'R3: not read again')
  const left = rig()
  left.fail(busy())
  await left.open()
  left.inquiries.closeThread(); await left.settle()
  const before = left.queries.length
  t.mock.timers.tick(60000); await left.settle()
  assert.equal(left.queries.length, before, 'left: nothing more')
  const locked = rig()
  locked.fail(busy())
  await locked.open()
  locked.inquiries.setLocked(true); await locked.settle()
  const then = locked.queries.length
  t.mock.timers.tick(60000); await locked.settle()
  assert.equal(locked.queries.length, then, 'locked: nothing more')
})

// A chat's unread entry (EntryWait): the same clock.
const settle = async () => { for (let turn = 0; turn < 12; turn++) await new Promise(resolve => setImmediate(resolve)) }
function chat() {
  const at: MessagePosition = { seconds: 1, nanoseconds: 0, id: 'first-unread' }
  const seen = { asked: 0, jumped: 0, failing: true, waiting: [] as boolean[] }
  const history = { moves: 0, nextLive: () => new Promise<void>(() => {}), idle: async () => {},
    messageTarget: async () => at,
    unreadTarget: async () => { seen.asked += 1; if (seen.failing) throw busy(); return at },
    unreadWaiting: (waiting: boolean) => { seen.waiting.push(waiting) },
    jump: async () => { seen.jumped += 1; return {} as HistorySnapshot } }
  const waits = new EntryWait(() => history as unknown as WaitingHistory)
  return { history: history as unknown as WaitingHistory, waits, seen }
}

test('a chat\'s unread entry the server answered busy tries again on the clock, held meanwhile, and goes once answered', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { history, waits, seen } = chat()
  waits.armUnread(history, { at: 1000, id: 'read' }, 'me')
  t.mock.timers.tick(1000); await settle()
  assert.equal(seen.asked, 1, 'at 1 s')
  assert.equal(waits.waiting, true, 'still busy: still waiting')
  assert.deepEqual(seen.waiting, [true], 'the window still holds its reading')
  t.mock.timers.tick(1999); await settle()
  assert.equal(seen.asked, 1, 'then 2 s')
  seen.failing = false
  t.mock.timers.tick(1); await settle()
  assert.equal(seen.asked, 2)
  assert.equal(seen.jumped, 1, 'went to its first unread')
  assert.equal(waits.waiting, false)
})

test('a chat\'s entry dropped stops its clock', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { history, waits, seen } = chat()
  waits.armUnread(history, { at: 1000, id: 'read' }, 'me')
  waits.drop(history)
  t.mock.timers.tick(60000); await settle()
  assert.equal(seen.asked, 0)
})
