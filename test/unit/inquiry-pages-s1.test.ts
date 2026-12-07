import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { ChannelInquiries } from '../../src/main/accounts/channel-inquiries'
import type { ReadCredentials, WatchEvents } from '../../src/main/network/firestore-rpc'
import { documents, type FirestoreDocument, type WireObject } from '../../src/main/network/firestore-values'

// Plan 2026-11-15-inquiry-older-pages S1 (review 13:4x; self-review 6 F3): an inquiry room held only its newest 300
// messages, so older ones could not be seen — and a reply to one, or a pin of one, showed nothing. Reading up now reads
// the page before the window's oldest row (tdesktop RepliesList::loadBefore), 80 at a time as a chat does (self-review 7 R1),
// keeps those rows live by their own document watches (B546) and holds at most 600.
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
  const watches: Watch[] = [], queries: WireObject[] = []
  let failing = false
  const reader = {
    getDocument: async () => roomDoc(pinned),
    watch: (target: Watch['target'], _signal: AbortSignal, events: WatchEvents) => { const watch = { target, events, stopped: false }; watches.push(watch); return () => { watch.stopped = true } },
    // The server's answer to a page query over `all`: its filter, its order, its cursor and its limit.
    query: async (_parent: string, query: WireObject) => {
      queries.push(query)
      if (failing) throw new Error('offline')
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
  return { all, watches, queries, inquiries, thread, live, open, items: () => inquiries.snapshot!.thread!.items, fail: (value: boolean) => { failing = value } }
}
const older = (inquiries: ChannelInquiries, thread: { requestId: string; inquiryId: string }) =>
  (inquiries as unknown as { older(request: typeof thread): Promise<void> }).older(thread)

test('S1: reading up a room of more than 300 shows the older messages, a reply to one and a pin of one', async () => {
  const { inquiries, thread, items, queries, open } = rig(330, ['m0005'], { 320: { replyToId: { stringValue: 'm0010' } } })
  await open()
  assert.equal(items().length, 300)
  assert.equal(inquiries.snapshot!.thread!.hasMore, true, 'a full live page: there may be more')
  await older(inquiries, thread)
  assert.equal(items().length, 330, 'the 30 older messages came')
  assert.equal(items()[0]!.id, 'm0001')
  assert.equal(inquiries.snapshot!.thread!.hasMore, false, 'fewer than a page: none left')
  const reply = items().find(item => item.id === 'm0320')!.reply
  assert.equal(reply?.state, 'ready', 'the reply quotes its older original')
  assert.ok(items().some(item => item.id === inquiries.snapshot!.thread!.pinnedIds[0]), 'the pin is among the room\'s messages')
  const query = queries[0] as { orderBy: unknown; limit: { value: number }; startAt: { values: [unknown, { referenceValue: string }] } }
  assert.equal(query.limit.value, 81, 'a page of 80 and one to tell if there is more (the reader takes at most 81)')
  assert.equal(query.startAt.values[1].referenceValue, `${room}/messages/m0031`, 'from the window\'s oldest row')
})

test('S1: the older rows are kept live by their own watches, the live page keeps adding new messages below', async () => {
  const { inquiries, thread, items, watches, live, all, open } = rig(330)
  await open()
  await older(inquiries, thread)
  const rowWatches = watches.filter(watch => watch.target.documents?.documents.some(name => name.includes('/messages/')))
  assert.ok(rowWatches.length > 0, 'the older rows are watched')
  assert.ok(rowWatches.every(watch => watch.target.documents!.documents.every(name => Number(name.slice(-4)) <= 30)), 'only the rows the live page does not own')
  // An older row is deleted on the server: its watch says so.
  const group = rowWatches.find(watch => watch.target.documents!.documents.includes(`${room}/messages/m0002`))!
  group.events.snapshot(new Map(group.target.documents!.documents.filter(name => !name.endsWith('m0002')).map(name => [name, all.find(doc => doc.name === name)!])))
  assert.ok(!items().some(item => item.id === 'm0002'), 'gone from the room')
  // A new message: the live page moves on and the window keeps its older rows.
  const next = message(331)
  live().events.snapshot(new Map([...all.slice(-299), next].map(doc => [doc.name, doc])))
  assert.equal(items().at(-1)!.id, 'm0331')
  assert.equal(items()[0]!.id, 'm0001', 'the older rows stay')
})

test('S1: past 600 the window gives up its newest rows and says so; «최근 메시지로 이동» takes the live page again', async () => {
  const { inquiries, thread, items, open } = rig(1000)
  await open()
  for (let page = 0; page < 4; page++) await older(inquiries, thread)
  assert.equal(items().length, 600)
  assert.equal(items()[0]!.id, 'm0381', 'the oldest read')
  assert.equal(inquiries.snapshot!.thread!.newerAvailable, true, 'it no longer reaches the newest')
  ;(inquiries as unknown as { latest(request: typeof thread): void }).latest(thread)
  assert.equal(items().length, 300)
  assert.equal(items().at(-1)!.id, 'm1000')
  assert.equal(inquiries.snapshot!.thread!.newerAvailable, false)
})

test('S1: a page leaves out what is at or before this account\'s own boundary, and a page of another room is not taken', async () => {
  const { inquiries, thread, queries, open } = rig(330)
  await open()
  inquiries.setMine(new Map([[inquiryId, { cutoff: { seconds: base + 3, nanoseconds: 0, id: '' }, removeRow: false }]]) as never)
  await older(inquiries, thread)
  const where = (queries[0] as { where?: { fieldFilter: { op: string; value: { timestampValue: { seconds: string } } } } }).where
  assert.equal(where?.fieldFilter.op, 'GREATER_THAN')
  assert.equal(where?.fieldFilter.value.timestampValue.seconds, String(base + 3))
  await assert.rejects(older(inquiries, { ...thread, requestId: '3f2504e0-4f89-41d3-9a0c-0305e82c3302' }), 'not the open room')
})

test('S1: the window reads up within 400 px of its top and stands where it was after the rows come in above', () => {
  const panel = readFileSync('src/renderer/src/channels/channel-inquiry-panel.tsx', 'utf8')
  assert.match(panel, /if \(element\.scrollTop < 400\) void loadOlder\(\)/)
  const restore = panel.indexOf('element.scrollTop += placeShift(above, row.getBoundingClientRect().top, element.getBoundingClientRect().top)')
  assert.ok(restore > 0 && restore < panel.indexOf('follower.changed(element, waiting.length)'), 'stood at again before the follower')
  assert.match(readFileSync('src/main/index.ts', 'utf8'), /handle\('inquiry-older', \(uid, raw\) => inquiries\(uid\)\.older\(inquiryThreadRequest\(raw\)\)\)/)
})
