import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mock, test } from 'node:test'
import { ChannelInquiries } from '../../src/main/accounts/channel-inquiries'
import type { ReadCredentials, WatchEvents } from '../../src/main/network/firestore-rpc'
import { documents, ReadFailure, type FirestoreDocument, type WireObject } from '../../src/main/network/firestore-values'

// Review 11:1x ② (reports/desktop/2026-11-16-1217-open.md §4 ②, self-review 10 P2 · its «처음 기다림», self-review 7 R7): an
// inquiry room's wait for the page around its first unread had no bound — a slow read could leave the room an empty list
// for minutes, where a chat waits at most unreadHoldMs (15 s, history-widget.tsx:88 · :316) and then shows its end, its
// reading held while the read goes on, and moves once when it comes. A room holding its reading for the network
// (entryHeld 'network') waited for its live page's next 'ready'; a watch that ended in 'error' never gave one, so the notice
// «연결되면 다시 찾습니다» stayed (inquiry-history.ts:116) — a chat's nextLive is let go when its reader fails
// (history-reader.ts:74 · :298). And a message sent while the room waited was not shown (R7): a chat's own input in the
// room ends its wait.
// A read once sent stays under way (its answer never comes), so a read made while the rig settles is still seen.
const credentials: ReadCredentials = { signal: new AbortController().signal, authorize: () => new Promise(() => {}) }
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
  // A query held until `release`, or let go with its signal (as FirestoreReader.query is).
  let gate: { open: Promise<void>; release: () => void; only: (query: WireObject) => boolean } | null = null
  let front = true
  const reader = {
    getDocument: async () => roomDoc(100, 200),
    watch: (target: Watch['target'], _signal: AbortSignal, events: WatchEvents) => { const watch = { target, events, stopped: false }; watches.push(watch); return () => { watch.stopped = true } },
    query: async (_parent: string, query: WireObject, signal?: AbortSignal) => {
      queries.push(query)
      if (gate && gate.only(query)) {
        const held = gate
        await new Promise<void>((resolve, reject) => { held.open.then(resolve); signal?.addEventListener('abort', () => reject(new ReadFailure('cancelled')), { once: true }) })
      }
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
  const inquiries = new ChannelInquiries('me', credentials, () => {}, () => ({ authorName: '나', authorPhotoURL: null }), () => front, () => {},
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
  const state = () => (inquiries as unknown as { thread: { sending: unknown } }).thread
  // A read sent is seen as `sending` (the call itself fails here, with no credentials); it is let go after.
  const marks = () => { const now = state().sending !== null; state().sending = null; return now }
  const hold = (only: (query: WireObject) => boolean = () => true) => { let release = () => {}; const open = new Promise<void>(resolve => { release = resolve }); gate = { open, release, only }; return () => { gate = null; release() } }
  return { hold, setFront: (on: boolean) => { front = on }, all, queries, inquiries, thread, tails, open, live, settle, value, marks, sent, fail: (error: Error | null) => { failing = error } }
}

const around = (query: WireObject) => (query as { limit: { value: number } }).limit.value === 61
const liveShown = (r: ReturnType<typeof rig>) => { assert.ok(r.value().items.some(item => item.id === 'm0500'), 'the live page stays'); assert.equal(r.value().newerAvailable, false); assert.equal(r.value().entryFound, undefined) }


test('15 s: a room whose first unread is still being read shows its end, holding its reading; found, it goes there once', async () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const r = rig()
    const open = r.hold(around)
    await r.open()
    assert.equal(r.value().entryWait, true)
    mock.timers.tick(14999); await r.settle()
    assert.equal(r.value().entryWait, true, 'within 15 s it waits, as a chat does')
    mock.timers.tick(1); await r.settle()
    assert.equal(r.value().entryWait, undefined, 'its end is shown')
    assert.equal(r.value().entryEnd, true)
    assert.equal(r.value().entryHeld, 'waiting', 'reading held, nothing said')
    assert.ok(r.value().items.some(item => item.id === 'm0500'))
    r.inquiries.readView(r.thread, { seenId: 'm0499', atBottom: true })
    assert.equal(r.marks(), false, 'the end it shows stands in for the wait: not read')
    open(); await r.settle()
    assert.deepEqual(r.value().entryFound, { id: 'm0101', seq: 1 }, 'the late read: the room goes to its first unread once')
    assert.equal(r.value().entryHeld, undefined)
    assert.equal(r.marks(), false, 'nothing read until the room says what it shows now')
  } finally { mock.timers.reset() }
})

test('15 s: the person moves up from the end shown — the read under way stops and is not put in', async () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const r = rig()
    const open = r.hold(around)
    await r.open()
    mock.timers.tick(15000); await r.settle()
    r.inquiries.readView(r.thread, { seenId: null, atBottom: false, person: true })
    assert.equal(r.value().entryHeld, 'other')
    open(); await r.settle()
    liveShown(r)
  } finally { mock.timers.reset() }
})

test('15 s: the person goes down at the end shown — the hold goes, the room reads, the late read is not put in', async () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const r = rig()
    const open = r.hold(around)
    await r.open()
    mock.timers.tick(15000); await r.settle()
    r.inquiries.readView(r.thread, { seenId: 'm0499', atBottom: true })
    r.inquiries.readView(r.thread, { seenId: null, atBottom: true, person: true })
    assert.equal(r.value().entryHeld, undefined)
    assert.equal(r.marks(), true)
    open(); await r.settle()
    liveShown(r)
  } finally { mock.timers.reset() }
})

test('the room\'s watch ends in error while it holds its reading for the network — the notice goes, nothing is read again', async () => {
  const r = rig()
  r.fail(new ReadFailure('network'))
  await r.open()
  assert.equal(r.value().entryHeld, 'network')
  r.fail(null)
  const before = r.queries.length
  r.tails().at(-1)!.events.state('error', new ReadFailure('permission'))
  await r.settle()
  assert.equal(r.value().entryHeld, 'other', 'no «연결되면 다시 찾습니다» left')
  assert.equal(r.queries.length, before, 'not read again')
})

test('R7: a message sent while the room waits for its first unread ends the wait — the room at its end, reading', async () => {
  const r = rig()
  const open = r.hold(around)
  await r.open()
  assert.equal(r.value().entryWait, true)
  await r.inquiries.send({ ...r.thread, messageId: 'A1B2C3D4-0000-4000-8000-000000000007', text: '보냄' } as never)
  assert.deepEqual(r.sent, ['A1B2C3D4-0000-4000-8000-000000000007'])
  assert.equal(r.value().entryWait, undefined, 'the wait is over')
  assert.equal(r.value().entryEnd, true)
  assert.equal(r.value().entryHeld, undefined, 'sent from its end: not held')
  open(); await r.settle()
  liveShown(r)
})

test('the window says the person\'s moves for a room that holds its reading while it waits', () => {
  const panel = readFileSync('src/renderer/src/channels/channel-inquiry-panel.tsx', 'utf8')
  assert.match(panel, /let input = 0, pressing = false, released = false, moved = readHeld === 'other'/)
})
