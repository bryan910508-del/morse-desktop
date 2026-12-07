import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ChannelInquiries } from '../../src/main/accounts/channel-inquiries'
import { EntryWait, type WaitingHistory } from '../../src/main/accounts/entry-wait'
import type { ReadCredentials, WatchEvents } from '../../src/main/network/firestore-rpc'
import { documents, ReadFailure, type FirestoreDocument, type WireObject } from '../../src/main/network/firestore-values'
import { reachability } from '../../src/main/network/reachability'
import type { HistorySnapshot, MessagePosition } from '../../src/shared/model'

// Review 21:4x (self-review 16 P4, contract inquiry-read-entry-1217 R3 «망 실패면 망이 오면 다시 찾음»): an unread entry whose
// read met no network waited only for the live listen's next «current». In a quiet room whose listen stayed up while only
// the read failed, that never came: the hold and its notice stayed until a message or a reconnect. tdesktop sends again
// every request it had no answer to as soon as its connection is up (mtproto/session_private.cpp:2655-2659 authKeyChecked →
// resendAll :2354-2372), whatever the history hears. Now whichever comes first: the next live, or the network said to be
// back (reachability, 047e2f7). A failure that is not the network's is not read again (R3).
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

const listening = (): number => (reachability as unknown as { listeners: Set<unknown> }).listeners.size

test('a quiet room whose read around met no network reads it again when the network is back, with no live', async () => {
  const r = rig()
  r.fail(new ReadFailure('network'))
  await r.open()
  assert.equal(r.value().entryHeld, 'network')
  r.fail(null)
  const before = r.queries.length
  reachability.returned('test'); await r.settle()
  assert.ok(r.queries.length > before, 'read around again')
  assert.deepEqual(r.value().entryFound, { id: 'm0101', seq: 1 }, 'at its first unread under its bar')
  assert.equal(r.value().entryHeld, undefined)
})

test('the network back but the read failing again: it keeps waiting, and goes on the next word; a refusal is not read again', async () => {
  const r = rig()
  r.fail(new ReadFailure('network'))
  await r.open()
  const first = r.queries.length
  reachability.returned('test'); await r.settle()
  assert.ok(r.queries.length > first, 'tried')
  assert.equal(r.value().entryHeld, 'network', 'still held for the network')
  r.fail(null)
  reachability.returned('test'); await r.settle()
  assert.deepEqual(r.value().entryFound, { id: 'm0101', seq: 1 })
  // R3: not the network's (a refusal, the data): held and said, never read again.
  const other = rig()
  other.fail(new ReadFailure('permission'))
  await other.open()
  assert.equal(other.value().entryHeld, 'failed')
  other.fail(null)
  const asked = other.queries.length
  reachability.returned('test'); await other.settle()
  assert.equal(other.queries.length, asked, 'not read again')
  assert.equal(other.value().entryHeld, 'failed')
})

test('one word to wait for while held; none once the room is left or locked', async () => {
  const base = listening()
  const r = rig()
  r.fail(new ReadFailure('network'))
  await r.open()
  assert.equal(listening(), base + 1, 'the hold waits for the network too')
  r.inquiries.closeThread(); await r.settle()
  assert.equal(listening(), base, 'left: nothing waits')
  const locked = rig()
  locked.fail(new ReadFailure('network'))
  await locked.open()
  assert.equal(listening(), base + 1)
  locked.inquiries.setLocked(true); await locked.settle()
  assert.equal(listening(), base, 'locked: nothing waits')
  const refused = rig()
  refused.fail(new ReadFailure('permission'))
  await refused.open()
  assert.equal(listening(), base, 'a refusal waits for nothing')
})

// A chat's unread entry (EntryWait): the same rule.
const settle = async () => { for (let turn = 0; turn < 12; turn++) await new Promise(resolve => setImmediate(resolve)) }
function chat() {
  const at: MessagePosition = { seconds: 1, nanoseconds: 0, id: 'first-unread' }
  const seen = { asked: 0, jumped: 0, failing: false, waiting: [] as boolean[], live: () => {} }
  const history = { moves: 0, nextLive: () => new Promise<void>(done => { seen.live = done }), idle: async () => {},
    messageTarget: async () => at,
    unreadTarget: async () => { seen.asked += 1; if (seen.failing) throw new ReadFailure('network'); return at },
    unreadWaiting: (waiting: boolean) => { seen.waiting.push(waiting) },
    jump: async () => { seen.jumped += 1; return {} as HistorySnapshot } }
  const waits = new EntryWait(() => history as unknown as WaitingHistory)
  return { history: history as unknown as WaitingHistory, waits, seen }
}

test('a chat\'s unread entry waiting for the network goes when the network is back, with no live', async () => {
  const { history, waits, seen } = chat()
  waits.armUnread(history, { at: 1000, id: 'read' }, 'me')
  reachability.returned('test'); await settle()
  assert.equal(seen.asked, 1)
  assert.equal(seen.jumped, 1, 'went to its first unread')
  assert.equal(waits.waiting, false)
})

test('a chat\'s entry: the network back but the read failing again keeps waiting; after a live a second failure lets go (as before)', async () => {
  const { history, waits, seen } = chat()
  seen.failing = true
  waits.armUnread(history, { at: 1000, id: 'read' }, 'me')
  reachability.returned('test'); await settle()
  assert.equal(seen.asked, 1, 'tried')
  assert.equal(waits.waiting, true, 'still waiting')
  assert.deepEqual(seen.waiting, [true], 'the window still holds its reading')
  seen.failing = false
  reachability.returned('test'); await settle()
  assert.equal(seen.jumped, 1)
  assert.equal(waits.waiting, false)
  // The live listen current again and the read failing: let go, as B598 gap 2 decided.
  const live = chat()
  live.seen.failing = true
  live.waits.armUnread(live.history, { at: 1000, id: 'read' }, 'me')
  live.seen.live(); await settle()
  assert.equal(live.seen.asked, 1)
  assert.equal(live.waits.waiting, false, 'let go')
})

test('a chat\'s entry waits for one word; none once dropped or replaced', async () => {
  const base = listening()
  const { history, waits } = chat()
  waits.armUnread(history, { at: 1000, id: 'read' }, 'me')
  assert.equal(listening(), base + 1)
  waits.arm(history, 'other')
  assert.equal(listening(), base + 1, 'replaced: still one')
  waits.drop(history)
  assert.equal(listening(), base, 'dropped: none')
})
