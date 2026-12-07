import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ChannelInquiries } from '../../src/main/accounts/channel-inquiries'
import { InquiryHistory } from '../../src/main/accounts/inquiry-history'
import type { ReadCredentials, WatchEvents } from '../../src/main/network/firestore-rpc'
import { documents, ReadFailure, type FirestoreDocument, type WireObject } from '../../src/main/network/firestore-values'
import type { SearchSnapshot } from '../../src/shared/search'

// Self-review 8 F1 · F2 (reports/desktop/2026-11-15-self-review-8.md, medium; review 18:2x: fix as proposed).
// F2: a page read up that came back after the joined window had trimmed its oldest rows (self-review 7 R6) was joined to
// the oldest row it was read from, which the window no longer held — one message fell out between and was never read
// again. A page whose start the window no longer has is let go now (Android's sameStart), and read again from the new one.
// F1: «최근 메시지로 이동» from a window read around a message said the window reached the newest before the live page
// answered (self-review 7 R3) — the rows it showed then were the old window's, and the room's wait for its end (R2) was
// spent on them. The window says it does not reach the newest until the live page's first answer, reads no page in
// between, and a result opened then is read around, not stood at in rows that are about to go.
const credentials: ReadCredentials = { signal: new AbortController().signal, authorize: async () => { throw new Error('offline') } }
const inquiryId = 'ch-a_me', room = `${documents}/channelInquiries/${inquiryId}`
const base = 1_790_000_000
const message = (n: number, extra: Record<string, WireObject> = {}): FirestoreDocument => ({
  name: `${room}/messages/m${String(n).padStart(4, '0')}`, updateTime: { seconds: String(base + n), nanos: 0 }, createTime: { seconds: String(base + n), nanos: 0 },
  fields: { senderId: { stringValue: n % 2 ? 'owner1' : 'me' }, senderType: { stringValue: n % 2 ? 'owner' : 'subscriber' }, type: { stringValue: 'text' },
    text: { stringValue: `글 ${n}` }, createdAt: { timestampValue: { seconds: String(base + n), nanos: 0 } }, ...extra } } as unknown as FirestoreDocument)
const roomDoc = (pinned: string[] = []): FirestoreDocument => ({ name: room, updateTime: { seconds: String(base), nanos: 0 }, createTime: { seconds: String(base), nanos: 0 },
  fields: { channelOwnerId: { stringValue: 'owner1' }, subscriberId: { stringValue: 'me' }, channelId: { stringValue: 'ch-a' }, channelName: { stringValue: '채널' },
    ...(pinned.length ? { pinnedForAllMessageIds: { arrayValue: { values: pinned.map(id => ({ stringValue: id })) } } } : {}) } } as unknown as FirestoreDocument)
type Watch = { target: { query?: { parent?: string; structuredQuery?: WireObject }; documents?: { documents: string[] } }; events: WatchEvents; stopped: boolean }
function rig(total: number, pinned: string[] = [], extra: Record<number, Record<string, WireObject>> = {}) {
  const all = Array.from({ length: total }, (_, index) => message(index + 1, extra[index + 1] ?? {}))
  const watches: Watch[] = [], queries: WireObject[] = [], parents: string[] = []
  let failing = false, holding = false
  const reader = {
    getDocument: async () => roomDoc(pinned),
    watch: (target: Watch['target'], _signal: AbortSignal, events: WatchEvents) => { const watch = { target, events, stopped: false }; watches.push(watch); return () => { watch.stopped = true } },
    // The server's answer to a page query over `all`: its filter, its order, its cursor and its limit.
    query: async (parent: string, query: WireObject, signal?: AbortSignal) => {
      queries.push(query); parents.push(parent)
      if (failing) throw new Error('offline')
      // A held read ends only with its cancellation, as a real read whose signal is aborted.
      if (holding) return new Promise<never>((_resolve, reject) => signal?.addEventListener('abort', () => reject(new ReadFailure('cancelled')), { once: true }))
      const q = query as { orderBy: [{ direction: string }]; limit: { value: number }; where?: { fieldFilter: { op: string; value: { timestampValue: { seconds: string } } } };
        startAt?: { before: boolean; values: [{ timestampValue: { seconds: string } }, { referenceValue: string }] } }
      const seconds = (doc: FirestoreDocument) => Number(doc.fields.createdAt!.timestampValue!.seconds)
      const compare = (doc: FirestoreDocument, at: number, name: string) => seconds(doc) - at || (doc.name < name ? -1 : doc.name > name ? 1 : 0)
      const ascending = q.orderBy[0].direction === 'ASCENDING', where = q.where?.fieldFilter
      let rows = all.filter(doc => !where || (where.op === 'GREATER_THAN' ? seconds(doc) > Number(where.value.timestampValue.seconds) : seconds(doc) >= Number(where.value.timestampValue.seconds)))
      rows = rows.sort((a, b) => compare(a, seconds(b), b.name) * (ascending ? 1 : -1))
      if (q.startAt) {
        const at = Number(q.startAt.values[0].timestampValue.seconds), name = q.startAt.values[1].referenceValue, before = q.startAt.before
        rows = rows.filter(doc => { const ahead = compare(doc, at, name) * (ascending ? 1 : -1); return before ? ahead >= 0 : ahead > 0 })
      }
      return rows.slice(0, q.limit.value)
    },
  }
  const hiddenIds = new Set<string>()
  const inquiries = new ChannelInquiries('me', credentials, () => {}, () => ({ authorName: '나', authorPhotoURL: null }), () => true, () => {}, async () => {}, async () => {}, (_room, id) => hiddenIds.has(id))
  ;(inquiries as unknown as { reader: unknown }).reader = reader
  const thread = { requestId: '3f2504e0-4f89-41d3-9a0c-0305e82c3301', inquiryId }
  const live = () => [...watches].reverse().find(watch => watch.target.query?.parent === room)!
  const open = async () => {
    inquiries.openThread(thread)
    await new Promise(resolve => setImmediate(resolve))
    live().events.snapshot(new Map(all.slice(-300).map(doc => [doc.name, doc])))
  }
  return { all, watches, queries, inquiries, thread, live, open, items: () => inquiries.snapshot!.thread!.items, parents, fail: (value: boolean) => { failing = value }, hold: (value: boolean) => { holding = value }, hiddenIds }
}
type Api = { searchMessages(request: object, id: string, query: string): Promise<SearchSnapshot>; jumpSearch(request: object, id: string, messageId: string): Promise<void>
  moreSearch(request: object, id: string): Promise<SearchSnapshot>; closeSearch(request: object, id: string): void }
const searchId = 'a9c4f3d2-1b6e-4c8a-9f0d-2e7b5a1c3d4e'
const ready = (watches: Watch[], all: FirestoreDocument[]) => {
  for (const watch of watches.filter(watch => watch.target.documents?.documents.some(name => name.includes('/messages/'))))
    watch.events.snapshot(new Map(watch.target.documents!.documents.map(name => [name, all.find(doc => doc.name === name)!])))
}



function pages(total: number, held = false) {
  const all = Array.from({ length: total }, (_, index) => message(index + 1))
  const tails: WatchEvents[] = [], queries: WireObject[] = [], gates: Array<() => void> = []
  let hold = held
  const reader = {
    watch: (target: { query?: unknown }, _signal: AbortSignal, events: WatchEvents) => { if (target.query) tails.push(events); return () => {} },
    query: (_parent: string, query: WireObject) => new Promise<FirestoreDocument[]>(resolve => {
      queries.push(query)
      const q = query as { orderBy: [{ direction: string }]; limit: { value: number }; startAt?: { before: boolean; values: [{ timestampValue: { seconds: string } }] } }
      const at = Number(q.startAt?.values[0].timestampValue.seconds ?? Infinity), ascending = q.orderBy[0].direction === 'ASCENDING', before = q.startAt?.before
      const rows = all.filter(doc => { const s = Number(doc.fields.createdAt!.timestampValue!.seconds); return ascending ? (before ? s >= at : s > at) : (before ? s <= at : s < at) })
      const go = () => resolve((ascending ? rows : rows.reverse()).slice(0, q.limit.value))
      if (hold) gates.push(go); else setImmediate(go)
    }),
  }
  const history = new InquiryHistory(reader as never, inquiryId, () => null, new AbortController().signal, { changed: () => {}, state: () => {} })
  history.start()
  const live = (from: number, to: number) => tails.at(-1)!.snapshot(new Map(all.slice(from - 1, to).map(doc => [doc.name, doc])))
  const numbers = () => [...history.rows.keys()].map(name => Number(name.slice(-4))).sort((x, y) => x - y)
  return { all, history, live, queries, gates, numbers, tails, hold: (value: boolean) => { hold = value } }
}
const at = (n: number) => ({ seconds: base + n, nanoseconds: 0, id: `m${String(n).padStart(4, '0')}` })

test('F2: a page read up that comes back after the joined window trimmed its oldest leaves no message out', async () => {
  const { history, live, gates, numbers, hold } = pages(3000)
  live(1701, 2000)
  for (let page = 0; page < 3; page++) await history.older()
  live(1761, 2060)
  assert.equal(history.rows.size, 600)
  hold(true)
  const reading = history.older()
  await new Promise(resolve => setImmediate(resolve))
  live(1762, 2061)
  gates.shift()!()
  await reading
  hold(false)
  const held = numbers()
  assert.deepEqual(held.slice(1).filter((n, index) => n !== held[index]! + 1), [], 'no message out of the window')
  assert.ok(held.includes(1462), 'the window\'s oldest after the trim stays')
  // Read up again from where the window starts now: on from there, no gap.
  await history.older()
  const after = numbers()
  assert.deepEqual(after.slice(1).filter((n, index) => n !== after[index]! + 1), [])
  assert.ok(after[0]! < 1462)
})

test('F1: ↓ from a window read around a message does not reach the newest until the live page answers, and reads no page meanwhile', async () => {
  const { history, live, queries } = pages(1000)
  live(701, 1000)
  assert.equal(await history.around(at(100)), true)
  history.latest()
  assert.equal(history.window.newerAvailable, true, 'the old rows are not the end')
  const read = queries.length
  await history.newer(); await history.older()
  assert.equal(queries.length, read, 'no page from the window let go')
  history.latest()
  assert.equal(history.window.newerAvailable, true, '↓ again keeps waiting')
  live(701, 1000)
  assert.equal(history.window.newerAvailable, false)
  assert.deepEqual([history.rows.size, [...history.rows.keys()].sort().at(-1)!.slice(-5)], [300, 'm1000'], 'the live page, at its end')
})

test('F1: a result opened while ↓ waits is read around, not stood at in the rows that are about to go', async () => {
  const { inquiries, thread, open, watches, all, items, live, queries } = rig(330, [], { 5: { text: { stringValue: '배송 언제 오나요' } }, 6: { text: { stringValue: '배송 확인' } } })
  await open()
  const api = inquiries as unknown as Api & { latest(request: object): void }
  await api.searchMessages(thread, searchId, '배송'); ready(watches, all)
  await api.jumpSearch(thread, searchId, 'm0005')
  assert.equal(inquiries.snapshot!.thread!.newerAvailable, true)
  api.latest(thread)
  assert.equal(inquiries.snapshot!.thread!.newerAvailable, true, 'waiting for the live page')
  assert.ok(items().some(item => item.id === 'm0006'), 'm0006 is still in the old rows')
  const read = queries.length
  await api.jumpSearch(thread, searchId, 'm0006')
  assert.ok(queries.length > read, 'read around it')
  assert.deepEqual(inquiries.snapshot!.thread!.focus?.id, 'm0006')
  live().events.snapshot(new Map(all.slice(-300).map(doc => [doc.name, doc])))
  assert.ok(items().some(item => item.id === 'm0006'), 'the window it stands in stays')
})
