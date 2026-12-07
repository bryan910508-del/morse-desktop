import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ChannelInquiries } from '../../src/main/accounts/channel-inquiries'
import { InquiryHistory } from '../../src/main/accounts/inquiry-history'
import type { ReadCredentials, WatchEvents } from '../../src/main/network/firestore-rpc'
import { documents, ReadFailure, type FirestoreDocument, type WireObject } from '../../src/main/network/firestore-values'
import type { SearchSnapshot } from '../../src/shared/search'

// Self-review 8 (reports/desktop/2026-11-15-self-review-8.md, review 17:1x — CONFIRMED low, fixed as approved).
// F3: a message hidden on this device («나에게만 삭제») or a history cleared up to a boundary left the room's search as it
// was — the result stayed, and opening it said «검색 결과가 변경되었거나 만료되었습니다». A chat's search hears it
// (session.ts hiddenChanged); the room's does now, also for a result older than the window.
// F5: a result opened while «최근 메시지로 이동» waited for the live page (self-review 7 R3) left a window that never
// read up — it had stopped that live page, the only thing that said the window was ready. A window read around a message
// is one to read from.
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


test('F3: a result hidden on this device leaves the room\'s search, older than the window too', async () => {
  const { inquiries, thread, open, watches, all, hiddenIds } = rig(330, [], { 5: { text: { stringValue: '배송 언제 오나요' } }, 320: { text: { stringValue: '배송 확인했습니다' } } })
  await open()
  const api = inquiries as unknown as Api
  await api.searchMessages(thread, searchId, '배송'); ready(watches, all)
  assert.deepEqual(inquiries.snapshot!.thread!.search?.hits.map(hit => hit.id), ['m0320', 'm0005'])
  hiddenIds.add('m0005')
  inquiries.refreshHidden()
  assert.deepEqual(inquiries.snapshot!.thread!.search?.hits.map(hit => hit.id), ['m0320'], 'outside the window: gone from the results')
  hiddenIds.add('m0320')
  inquiries.refreshHidden()
  assert.deepEqual(inquiries.snapshot!.thread!.search?.hits.map(hit => hit.id), [])
})

test('F3: a history cleared up to a boundary takes the results at or before it', async () => {
  const { inquiries, thread, open, watches, all } = rig(330, [], { 5: { text: { stringValue: '배송 언제 오나요' } }, 320: { text: { stringValue: '배송 확인했습니다' } } })
  await open()
  const api = inquiries as unknown as Api
  await api.searchMessages(thread, searchId, '배송'); ready(watches, all)
  inquiries.setMine(new Map([[inquiryId, { cutoff: { seconds: base + 100, nanoseconds: 0, id: '' }, removeRow: false }]]) as never)
  assert.deepEqual(inquiries.snapshot!.thread!.search?.hits.map(hit => hit.id), ['m0320'])
})

test('F5: a result opened while ↓ waits for the live page reads up from where it opened', async () => {
  const all = Array.from({ length: 1000 }, (_, index) => message(index + 1))
  const tails: WatchEvents[] = [], queries: WireObject[] = []
  const reader = {
    watch: (target: { query?: unknown }, _signal: AbortSignal, events: WatchEvents) => { if (target.query) tails.push(events); return () => {} },
    query: async (_parent: string, query: WireObject) => {
      queries.push(query)
      const q = query as { orderBy: [{ direction: string }]; limit: { value: number }; startAt?: { before: boolean; values: [{ timestampValue: { seconds: string } }] } }
      const at = Number(q.startAt?.values[0].timestampValue.seconds ?? Infinity), ascending = q.orderBy[0].direction === 'ASCENDING', before = q.startAt?.before
      const rows = all.filter(doc => { const s = Number(doc.fields.createdAt!.timestampValue!.seconds); return ascending ? (before ? s >= at : s > at) : (before ? s <= at : s < at) })
      return (ascending ? rows : rows.reverse()).slice(0, q.limit.value)
    },
  }
  const history = new InquiryHistory(reader as never, inquiryId, () => null, new AbortController().signal, { changed: () => {}, state: () => {} })
  history.start()
  tails.at(-1)!.snapshot(new Map(all.slice(700).map(doc => [doc.name, doc])))
  const at = (n: number) => ({ seconds: base + n, nanoseconds: 0, id: `m${String(n).padStart(4, '0')}` })
  assert.equal(await history.around(at(100)), true)
  history.latest()
  assert.equal(await history.around(at(300)), true, 'the second result opens')
  const read = queries.length
  await history.older()
  assert.equal(queries.length - read, 1, 'it reads up')
  assert.ok([...history.rows.keys()].some(name => name.endsWith('/m0230')), 'the page before the window')
  history.close()
})
