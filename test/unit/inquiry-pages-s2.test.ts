import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { ChannelInquiries } from '../../src/main/accounts/channel-inquiries'
import type { ReadCredentials, WatchEvents } from '../../src/main/network/firestore-rpc'
import { documents, type FirestoreDocument, type WireObject } from '../../src/main/network/firestore-values'
import { inquiryFirstUnread } from '../../src/renderer/src/channels/inquiry-entry'
import { EndFollower } from '../../src/renderer/src/history/keep-bottom'

// Plan 2026-11-15-inquiry-older-pages S2 (review 13:4x; self-review 6 F3): a room whose first unread was older than its
// newest 300 put «읽지 않은 메시지» over the oldest of the 300 — above messages that were read, under ones that were not.
// It now opens around that first unread, as tdesktop's sublist opens around its inbox read till (RepliesList::
// buildFromData → computeInboxReadTillFull → loadAround): the window waits (nothing shown or read), reads half a page
// each side, and stands on its own — new messages are not added until reading down reaches them (applyUpdate
// `_skippedAfter != 0`), «최근 메시지로 이동» goes back to the live page, and it is never «at the room's end».
const credentials: ReadCredentials = { signal: new AbortController().signal, authorize: async () => { throw new Error('offline') } }
const inquiryId = 'ch-a_me', room = `${documents}/channelInquiries/${inquiryId}`
const base = 1_790_000_000
const name = (n: number) => `m${String(n).padStart(4, '0')}`
// Odd ones are the owner's (the other side), even ones this subscriber's.
const message = (n: number): FirestoreDocument => ({
  name: `${room}/messages/${name(n)}`, updateTime: { seconds: String(base + n), nanos: 0 }, createTime: { seconds: String(base + n), nanos: 0 },
  fields: { senderId: { stringValue: n % 2 ? 'owner1' : 'me' }, senderType: { stringValue: n % 2 ? 'owner' : 'subscriber' }, type: { stringValue: 'text' },
    text: { stringValue: `글 ${n}` }, createdAt: { timestampValue: { seconds: String(base + n), nanos: 0 } } } } as unknown as FirestoreDocument)
// This subscriber has read to message `read`; the server counts `unread` of the owner's after it.
const roomDoc = (read: number, unread: number): FirestoreDocument => ({ name: room, updateTime: { seconds: String(base), nanos: 0 }, createTime: { seconds: String(base), nanos: 0 },
  fields: { channelOwnerId: { stringValue: 'owner1' }, subscriberId: { stringValue: 'me' }, channelId: { stringValue: 'ch-a' }, channelName: { stringValue: '채널' },
    unreadForSubscriber: { integerValue: String(unread) },
    lastReadAt: { mapValue: { fields: { me: { timestampValue: { seconds: String(base + read), nanos: 0 } } } } },
    lastReadMessageId: { mapValue: { fields: { me: { stringValue: name(read) } } } } } } as unknown as FirestoreDocument)
type Watch = { target: { query?: { parent?: string } }; events: WatchEvents; stopped: boolean }
function rig(total: number, read: number, unread: number) {
  const all = Array.from({ length: total }, (_, index) => message(index + 1))
  const watches: Watch[] = [], queries: WireObject[] = []
  let failing = false
  const reader = {
    getDocument: async () => roomDoc(read, unread),
    watch: (target: Watch['target'], _signal: AbortSignal, events: WatchEvents) => { const watch = { target, events, stopped: false }; watches.push(watch); return () => { watch.stopped = true } },
    query: async (_parent: string, query: WireObject) => {
      queries.push(query)
      if (failing) throw new Error('offline')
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
  const inquiries = new ChannelInquiries('me', credentials, () => {}, () => ({ authorName: '나', authorPhotoURL: null }), () => true, () => {}, async () => {}, async () => {})
  ;(inquiries as unknown as { reader: unknown }).reader = reader
  const thread = { requestId: '3f2504e0-4f89-41d3-9a0c-0305e82c3301', inquiryId }
  const tails = () => watches.filter(watch => watch.target.query?.parent === room)
  const settle = async () => { for (let turn = 0; turn < 8; turn++) await new Promise(resolve => setImmediate(resolve)) }
  const open = async () => {
    inquiries.openThread(thread)
    await settle()
    tails().at(-1)!.events.snapshot(new Map(all.slice(-300).map(doc => [doc.name, doc])))
  }
  const value = () => inquiries.snapshot!.thread!
  const marking = () => (inquiries as unknown as { thread: { sending: unknown } }).thread.sending !== null
  return { all, watches, queries, inquiries, thread, tails, open, settle, value, marking, fail: (on: boolean) => { failing = on } }
}
const call = <T>(inquiries: ChannelInquiries, method: string, thread: object): Promise<T> => (inquiries as unknown as Record<string, (request: object) => Promise<T>>)[method]!(thread)

test('S2: a first unread older than the first page — the room waits, reads around it and the bar stands over it', async () => {
  // Read to m0100; the owner's m0101 · m0103 · … are unread (200 of them); the newest 300 are m0201–m0500.
  const { inquiries, thread, settle, value, marking, tails, all } = rig(500, 100, 200)
  inquiries.openThread(thread)
  await settle()
  tails().at(-1)!.events.snapshot(new Map(all.slice(-300).map(doc => [doc.name, doc])))
  assert.equal(value().entryWait, true, 'the first page does not hold the first unread: the room waits')
  inquiries.readView(thread, { seenId: 'm0499', atBottom: true })
  assert.equal(marking(), false, 'nothing is read while it waits')
  await settle()
  assert.equal(value().entryWait, undefined)
  const items = value().items
  assert.equal(items.find(item => item.id === 'm0101') !== undefined, true, 'the window holds the first unread')
  assert.equal(items[0]!.id, 'm0042', 'half a page before it, itself among them')
  assert.equal(items.at(-1)!.id, 'm0161', 'and half a page after')
  assert.equal(value().newerAvailable, true, 'it does not reach the newest')
  assert.equal(inquiryFirstUnread(items, value().readTill, value().unread, !value().newerAvailable), 'm0101', 'the bar over the true first unread')
  assert.equal(tails()[0]!.stopped, true, 'the live page stops: new messages are not added to a window that does not reach them')
})

test('S2: a window around the first unread is never at the room\'s end, reads down to it, and «최근 메시지로 이동» takes the live page', async () => {
  const { inquiries, thread, open, settle, value, marking, tails, all } = rig(500, 100, 200)
  await open(); await settle()
  inquiries.readView(thread, { seenId: null, atBottom: true })
  assert.equal(marking(), false, 'at the bottom of a window that does not reach the newest: nothing is read to the end')
  await call(inquiries, 'newer', thread)
  assert.equal(value().items.at(-1)!.id, 'm0241', 'the page below, 80 more')
  for (let page = 0; page < 4; page++) await call(inquiries, 'newer', thread)
  assert.equal(value().newerAvailable, false, 'it reached the newest')
  assert.equal(value().items.at(-1)!.id, 'm0500')
  const tail = tails().at(-1)!
  assert.equal(tail.stopped, false, 'and joins a live page listened to again')
  tail.events.snapshot(new Map([...all.slice(-299), message(501)].map(doc => [doc.name, doc])))
  assert.equal(value().items.at(-1)!.id, 'm0501', 'new messages are added again')
  assert.ok(value().items.length <= 600)
  // Around again, then «최근 메시지로 이동».
  const again = rig(500, 100, 200)
  await again.open(); await again.settle()
  ;(again.inquiries as unknown as { latest(request: object): void }).latest(again.thread)
  const live = again.tails().at(-1)!
  assert.equal(live.stopped, false)
  live.events.snapshot(new Map(again.all.slice(-300).map(doc => [doc.name, doc])))
  assert.equal(again.value().newerAvailable, false)
  assert.equal(again.value().items.at(-1)!.id, 'm0500')
})

test('S2: when the first unread cannot be read the room opens at its end with no bar; inside the first page nothing waits', async () => {
  const failing = rig(500, 100, 200)
  failing.fail(true)
  await failing.open(); await failing.settle()
  assert.equal(failing.value().entryWait, undefined)
  assert.equal(failing.value().entryEnd, true, 'the end, no bar — never the bar in the wrong place')
  // Review 08:1x (inquiry-around-fail.test.ts): and nothing read there — not the network (a plain error). Review 10:5x D-2:
  // the room says the unread could not be loaded ('failed'), and does not read around again.
  assert.equal(failing.value().entryHeld, 'failed')
  assert.equal(failing.value().items.length, 300, 'the live page stays')
  const inside = rig(500, 400, 50)
  await inside.open(); await inside.settle()
  assert.equal(inside.value().entryWait, undefined, 'the first unread is in the first page')
  assert.equal(inside.queries.length, 0, 'nothing is read around')
})

test('S2: the count bounds the bar only in a window that reaches the end; a read position covering the target sends nothing', async () => {
  const at = 1_750_000_000_000
  const item = (id: string, ms: number) => ({ id, own: false, system: false, createdAt: at + ms }) as never
  const items = [item('a1', 1), item('a2', 2), item('a3', 3)]
  assert.equal(inquiryFirstUnread(items, { at: at + 1, id: 'a1' }, 1), 'a3', 'at the end: no higher than the count')
  assert.equal(inquiryFirstUnread(items, { at: at + 1, id: 'a1' }, 1, false), 'a2', 'around the first unread: after the read position')
  const main = readFileSync('src/main/accounts/channel-inquiries.ts', 'utf8')
  assert.match(main, /inquiryReadTarget\(state\.rows\.values\(\), this\.uid, this\.ownView\(state, view\), state\.marked, state\.value\?\.readTill \?\? null\)/)
})

test('S2: the window reads down within a screen of its bottom, follows no end it does not reach, and shows nothing while it waits', () => {
  const follower = new EndFollower()
  follower.reaches(false)
  const box = { scrollHeight: 1000, scrollTop: 700, clientHeight: 300 }
  follower.scrolled(box)
  const grown = { ...box, scrollHeight: 2000 }
  follower.changed(grown, 0)
  assert.equal(grown.scrollTop, 700, 'a page added below keeps the view where it is')
  const panel = readFileSync('src/renderer/src/channels/channel-inquiry-panel.tsx', 'utf8')
  assert.match(panel, /else if \(distance < element\.clientHeight\) void loadNewer\(\)/)
  assert.match(panel, /follower\.reaches\(!thread\?\.newerAvailable\)/)
  assert.match(panel, /\|\| thread\.entryWait \? <div className="empty-state"><Spinner size=\{22\} \/><\/div>/)
  assert.match(panel, /const atBottom = !covered && !newerNow\.current && /)
  assert.match(readFileSync('src/main/index.ts', 'utf8'), /handle\('inquiry-newer', \(uid, raw\) => inquiries\(uid\)\.newer\(inquiryThreadRequest\(raw\)\)\)/)
})
