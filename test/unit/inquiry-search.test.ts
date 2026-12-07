import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { ChannelInquiries } from '../../src/main/accounts/channel-inquiries'
import type { ReadCredentials, WatchEvents } from '../../src/main/network/firestore-rpc'
import { documents, ReadFailure, type FirestoreDocument, type WireObject } from '../../src/main/network/firestore-values'
import type { SearchSnapshot } from '../../src/shared/search'

// Review 14:4x (the user's decision for the three apps: results, not a filtered list; a result opens its message): an
// inquiry room had no search of its own. It now has a chat's search (message-search.ts) over the room's messages, in the
// chat's side panel: the room's messages read from the server page by page apart from its window, a result opening the
// room at that message — read around it when the window does not hold it (S2 around), as tdesktop's ComposeSearch
// activation opens the history at the message (history_widget.cpp:7106-7128) and a sublist has the same search
// (history_view_chat_section.cpp:6174-6206).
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
  const inquiries = new ChannelInquiries('me', credentials, () => {}, () => ({ authorName: '나', authorPhotoURL: null }), () => true, () => {}, async () => {}, async () => {})
  ;(inquiries as unknown as { reader: unknown }).reader = reader
  const thread = { requestId: '3f2504e0-4f89-41d3-9a0c-0305e82c3301', inquiryId }
  const live = () => [...watches].reverse().find(watch => watch.target.query?.parent === room)!
  const open = async () => {
    inquiries.openThread(thread)
    await new Promise(resolve => setImmediate(resolve))
    live().events.snapshot(new Map(all.slice(-300).map(doc => [doc.name, doc])))
  }
  return { all, watches, queries, inquiries, thread, live, open, items: () => inquiries.snapshot!.thread!.items, parents, fail: (value: boolean) => { failing = value }, hold: (value: boolean) => { holding = value } }
}
type Api = { searchMessages(request: object, id: string, query: string): Promise<SearchSnapshot>; jumpSearch(request: object, id: string, messageId: string): Promise<void>
  moreSearch(request: object, id: string): Promise<SearchSnapshot>; closeSearch(request: object, id: string): void }
const searchId = 'a9c4f3d2-1b6e-4c8a-9f0d-2e7b5a1c3d4e'
const ready = (watches: Watch[], all: FirestoreDocument[]) => {
  for (const watch of watches.filter(watch => watch.target.documents?.documents.some(name => name.includes('/messages/'))))
    watch.events.snapshot(new Map(watch.target.documents!.documents.map(name => [name, all.find(doc => doc.name === name)!])))
}

test('a room\'s search reads its messages from the server, older than its window too, and names who wrote each', async () => {
  const { inquiries, thread, open, watches, queries, parents, all } = rig(330, [], { 5: { text: { stringValue: '배송 언제 오나요' } }, 320: { text: { stringValue: '배송 확인했습니다' } } })
  await open()
  const api = inquiries as unknown as Api
  assert.equal(typeof api.searchMessages, 'function', 'the room has a search')
  const first = await api.searchMessages(thread, searchId, '배송')
  assert.deepEqual(first.hits.map(hit => hit.id), ['m0320', 'm0005'], 'newest first, the one older than the window too')
  assert.deepEqual(first.hits.map(hit => hit.sender), ['나', '채널'], 'this side, and the channel this subscriber asks')
  assert.equal(parents[0], room, 'the room\'s own messages')
  const query = queries[0] as { orderBy: [{ direction: string }]; limit: { value: number } }
  assert.equal(query.orderBy[0].direction, 'DESCENDING'); assert.equal(query.limit.value, 81)
  ready(watches, all)
  assert.equal(inquiries.snapshot!.thread!.search?.status, 'ready', 'the results come to the room\'s panel')
  assert.equal(inquiries.snapshot!.thread!.search?.hits.length, 2)
})

test('a result opens the room at its message — around it when the window does not hold it', async () => {
  const { inquiries, thread, open, watches, all, items } = rig(330, [], { 5: { text: { stringValue: '배송 언제 오나요' } }, 320: { text: { stringValue: '배송 확인했습니다' } } })
  await open()
  const api = inquiries as unknown as Api
  await api.searchMessages(thread, searchId, '배송'); ready(watches, all)
  await api.jumpSearch(thread, searchId, 'm0320')
  assert.deepEqual(inquiries.snapshot!.thread!.focus, { id: 'm0320', seq: 1 }, 'in the window: it stands there')
  assert.equal(inquiries.snapshot!.thread!.newerAvailable, false)
  await api.jumpSearch(thread, searchId, 'm0005')
  assert.ok(items().some(item => item.id === 'm0005'), 'read around the older one')
  assert.equal(items()[0]!.id, 'm0001')
  assert.deepEqual(inquiries.snapshot!.thread!.focus, { id: 'm0005', seq: 2 })
  assert.equal(inquiries.snapshot!.thread!.newerAvailable, true, 'a window that does not reach the newest')
  await assert.rejects(api.jumpSearch(thread, searchId, 'm0006'), 'only a result of the search')
})

test('a result whose read around it ↓ lets go ends quietly, and does not stand on a message the room does not hold', async () => {
  // Self-review 7 R5: around() says false when something newer let it go (here ↓, latest) — the jump ends there, without
  // «메시지로 이동하지 못했습니다» and without a focus on a row the window does not have.
  const { inquiries, thread, open, watches, all, items, hold } = rig(330, [], { 5: { text: { stringValue: '배송 언제 오나요' } }, 320: { text: { stringValue: '배송 확인했습니다' } } })
  await open()
  const api = inquiries as unknown as Api & { latest(request: object): void }
  await api.searchMessages(thread, searchId, '배송'); ready(watches, all)
  hold(true)
  const jump = api.jumpSearch(thread, searchId, 'm0005')
  await new Promise(resolve => setImmediate(resolve))
  api.latest(thread)
  assert.equal(await jump.then(() => 'quiet', error => `thrown: ${(error as Error).message}`), 'quiet')
  assert.equal(inquiries.snapshot!.thread!.focus, undefined, 'no focus on m0005')
  assert.ok(!items().some(item => item.id === 'm0005'))
})

test('the search belongs to the open room: another request is refused, and closing the room or the panel ends it', async () => {
  const { inquiries, thread, open } = rig(330, [], { 5: { text: { stringValue: '배송' } } })
  await open()
  const api = inquiries as unknown as Api
  await assert.rejects(api.searchMessages({ ...thread, requestId: '3f2504e0-4f89-41d3-9a0c-0305e82c3302' }, searchId, '배송'))
  await api.searchMessages(thread, searchId, '배송')
  api.closeSearch(thread, searchId)
  assert.equal(inquiries.snapshot!.thread!.search, undefined)
  await assert.rejects(api.moreSearch(thread, searchId), 'closed')
})

test('the panel: the room\'s search beside it as a chat\'s, from its menu and from Ctrl+F; a result stands in the middle', () => {
  const window = readFileSync('src/renderer/src/window/main-window.tsx', 'utf8')
  assert.match(window, /inquiryMain && inquiry\.thread \? right === 'search' \? <InquirySearchPanel key=\{inquiry\.thread\} accountUid=\{accountUid\} inquiryId=\{inquiry\.thread\} \/>/)
  assert.match(window, /else if \(state\.inquiry\?\.thread && \(state\.channelId === null \|\| state\.right === 'inquiry'\)\) controller\.searchInquiry\(state\.inquiry\.channelId, state\.inquiry\.thread\)/)
  const panel = readFileSync('src/renderer/src/channels/channel-inquiry-panel.tsx', 'utf8')
  assert.match(panel, /\{ label: tr\('대화 안 검색'\), icon: <Search size=\{18\} \/>, onSelect: \(\) => controller\.searchInquiry\(channelId, inquiryId\) \}/)
  assert.match(panel, /row\.scrollIntoView\(\{ block: 'center' \}\)/)
  assert.match(panel, /highlighted=\{focused === item\.id\}/)
  const search = readFileSync('src/renderer/src/history/chat-search.tsx', 'utf8')
  assert.match(search, /window\.morse\.searchInquiry\(accountUid, request\(\), id, text\)/)
  assert.match(search, /window\.morse\.searchMessages\(accountUid, chatId, id, text\)/, 'a chat\'s search as it was')
  assert.match(readFileSync('src/main/index.ts', 'utf8'), /handle\('search-inquiry', \(uid, raw, id, query\) => inquiries\(uid\)\.searchMessages\(inquiryThreadRequest\(raw\), identifier\(id\), searchQuery\(query\)\)\)/)
})
