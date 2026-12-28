import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { ChannelInquiries } from '../../src/main/accounts/channel-inquiries'
import type { ReadCredentials, WatchEvents } from '../../src/main/network/firestore-rpc'
import { documents, ReadFailure, type FirestoreDocument, type WireObject } from '../../src/main/network/firestore-values'

// Review 08:4x (as Android): a room holding its reading at its end (entryHeld, inquiry-around-fail.test.ts) lets it go when
// the person chooses the end — «최근 메시지로 이동» (↓), or a send from the room. A search result or the person's own input
// up is a move away: the hold stays and the first unread is not read around again.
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
  const state = () => (inquiries as unknown as { thread: { sending: unknown } }).thread
  // A read sent is seen as `sending` (the call itself fails here, with no credentials); it is let go after.
  const marks = () => { const now = state().sending !== null; state().sending = null; return now }
  return { all, queries, inquiries, thread, tails, open, live, settle, value, marks, sent, fail: (error: Error | null) => { failing = error } }
}

test('held → ↓: the room goes to its end and reads there', async () => {
  const r = rig()
  r.fail(new ReadFailure('network'))
  await r.open()
  assert.equal(r.value().entryHeld, 'network')
  r.inquiries.latest(r.thread)
  assert.equal(r.value().entryHeld, undefined, 'the person chose the end')
  r.marks()
  r.inquiries.readView(r.thread, { seenId: 'm0499', atBottom: true })
  assert.equal(r.marks(), true, 'read at its end')
  r.fail(null)
  const before = r.queries.length
  await r.live()
  assert.equal(r.queries.length, before, 'not read around again')
  // At the live page already, ↓ says the person's input at the end (main latest is for a window short of the newest).
  const panel = readFileSync('src/renderer/src/channels/channel-inquiry-panel.tsx', 'utf8')
  assert.match(panel, /if \(thread\?\.newerAvailable\) toLatest\(\)\n {4}else if \(thread\?\.entryHeld\) void window\.morse\.inquiryReadView\(accountUid, \{ requestId, inquiryId \}, \{ seenId: null, atBottom: true, person: true \}\)/)
  assert.match(panel, /<button className="history-down" aria-label=\{withUnread\(tr\('최근 메시지로 이동'\), thread\?\.unread \?\? 0\)\} onClick=\{goDown\}>/)
})

test('held → a send from the room: the hold goes', async () => {
  const r = rig()
  r.fail(new ReadFailure('network'))
  await r.open()
  await r.inquiries.send({ ...r.thread, messageId: 'A1B2C3D4-0000-4000-8000-000000000002', text: '보냄' } as never)
  assert.equal(r.value().entryHeld, undefined)
})

test('held → a search result: the hold stays, nothing said, not read around again', async () => {
  const r = rig()
  r.fail(new ReadFailure('network'))
  await r.open()
  // A result the window holds (m0450): the room stands at it.
  ;(r.inquiries as unknown as { thread: { search: unknown } }).thread.search = { id: 's1', target: () => ({ seconds: base + 450, nanoseconds: 0, id: name(450) }), close: () => {} }
  await r.inquiries.jumpSearch(r.thread, 's1', name(450))
  assert.equal(r.value().entryHeld, 'other')
  r.inquiries.readView(r.thread, { seenId: 'm0449', atBottom: true })
  assert.equal(r.marks(), false, 'still held')
  r.fail(null)
  const before = r.queries.length
  await r.live()
  assert.equal(r.queries.length, before)
})
