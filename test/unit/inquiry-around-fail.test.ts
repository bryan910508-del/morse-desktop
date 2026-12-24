import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { ChannelInquiries } from '../../src/main/accounts/channel-inquiries'
import type { ReadCredentials, WatchEvents } from '../../src/main/network/firestore-rpc'
import { documents, ReadFailure, type FirestoreDocument, type WireObject } from '../../src/main/network/firestore-values'
import { inquiryReadView } from '../../src/shared/channel-inquiries'

// Review 08:1x (reports/desktop/2026-11-16-around-fail.md §3, F-a · F-b · F-c): a room whose first unread is older than its
// first page waits for the page around it (S2). When that read failed the room opened at its end, and the view of its end
// read the room to its newest (inquiryReadTarget atBottom → markMorseInquiryRead) — the unread above the window, never
// shown, went read with no scrolling. A chat's unread entry holds reading while its read around waits for the network
// (B617) and reads it again once live (#5-D EntryWait, entry-wait.ts:47); the room does the same now: it holds its
// reading, says so when the network was the reason, reads around again once its live page is current, and lets the hold
// go when the person goes down to its end or sends from it (Q1); not found (Q2), it holds and says nothing.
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

test('① the read around the first unread meets no network: the room opens at its end, holds its reading and says so', async () => {
  const r = rig()
  r.fail(new ReadFailure('network'))
  await r.open()
  assert.equal(r.value().entryWait, undefined)
  assert.equal(r.value().entryEnd, true, 'the end, no bar (as before)')
  assert.equal(r.value().entryHeld, 'network', 'held, and the room says the network was the reason')
  r.inquiries.readView(r.thread, { seenId: 'm0499', atBottom: true })
  assert.equal(r.marks(), false, 'at its end in front, nothing is read: the unread above the window were never shown')
  // Another reason: held, nothing read again. Review 10:5x D-2: and the room says the unread could not be loaded.
  const other = rig()
  other.fail(new ReadFailure('permission'))
  await other.open()
  assert.equal(other.value().entryHeld, 'failed')
  other.inquiries.readView(other.thread, { seenId: null, atBottom: true })
  assert.equal(other.marks(), false)
})

test('② once the live page is current again the room reads around its first unread and stands at it under its bar', async () => {
  const r = rig()
  r.fail(new ReadFailure('network'))
  await r.open()
  r.fail(null)
  const before = r.queries.length
  await r.live()
  assert.ok(r.queries.length > before, 'read around again')
  assert.deepEqual(r.value().entryFound, { id: 'm0101', seq: 1 }, 'the first unread after the read position it opened with')
  assert.equal(r.value().entryHeld, undefined, 'it reads as a room opened around its first unread does')
  assert.ok(r.value().items.some(item => item.id === 'm0101'))
  assert.equal(r.value().newerAvailable, true)
  r.inquiries.readView(r.thread, { seenId: 'm0101', atBottom: false })
  assert.equal(r.marks(), true, 'what it shows is read')
  // No network again: it waits for the next time.
  const again = rig()
  again.fail(new ReadFailure('network'))
  await again.open(); await again.live()
  assert.equal(again.value().entryHeld, 'network')
  again.fail(null); await again.live()
  assert.equal(again.value().entryFound?.id, 'm0101')
})

test('③ the person going down to the end by their own input, or sending from the room, lets the hold go', async () => {
  const r = rig()
  r.fail(new ReadFailure('network'))
  await r.open()
  assert.equal(r.value().entryHeld, 'network')
  r.inquiries.readView(r.thread, { seenId: null, atBottom: true, person: true })
  assert.equal(r.value().entryHeld, undefined)
  assert.equal(r.marks(), true, 'read to its end')
  const before = r.queries.length
  await r.live()
  assert.equal(r.queries.length, before, 'not read around again once let go')
  const send = rig()
  send.fail(new ReadFailure('network'))
  await send.open()
  assert.equal(send.value().entryHeld, 'network')
  await send.inquiries.send({ ...send.thread, messageId: 'A1B2C3D4-0000-4000-8000-000000000001', text: '안녕하세요' } as never)
  assert.deepEqual(send.sent, ['A1B2C3D4-0000-4000-8000-000000000001'])
  assert.equal(send.value().entryHeld, undefined, 'a send from the room lets it go')
})

test('④ the person moving elsewhere (their own input up, a search result) stops the read around again', async () => {
  // Review 08:4x: «최근 메시지로 이동» is not a move away — the person chose the end (inquiry-held-down.test.ts).
  for (const move of ['input'] as const) {
    const r = rig()
    r.fail(new ReadFailure('network'))
    await r.open()
    if (move === 'input') r.inquiries.readView(r.thread, { seenId: null, atBottom: false, person: true })
    assert.equal(r.value().entryHeld, 'other', `${move}: held, nothing said`)
    r.fail(null)
    const before = r.queries.length
    await r.live()
    assert.equal(r.queries.length, before, `${move}: not read around again`)
    assert.equal(r.value().entryFound, undefined)
    r.inquiries.readView(r.thread, { seenId: 'm0499', atBottom: true })
    assert.equal(r.marks(), false, `${move}: still held`)
  }
  const channel = readFileSync('src/main/accounts/channel-inquiries.ts', 'utf8')
  assert.match(channel, /const \{ state, search \} = this\.requireSearch\(request, id\)\n {4}this\.moved\(state\)/, 'a search result is a move')
})

test('Q2: not found after the read position (no message from the other side in the pages read) — at its read position, nothing said, not read again', async () => {
  // m0101–m0200 are this side's own: the 60 rows read after the read position hold none of the other side's.
  // Review 12:1x P2: the room stands at its read position, read down from there (tdesktop loadAround(readTill)), not held at
  // its end; the window does not reach the newest, so nothing is read before the room says what it shows.
  const r = rig(n => n > 200 && n % 2 === 1)
  await r.open()
  assert.equal(r.value().entryHeld, undefined)
  assert.deepEqual(r.value().entryFound, { id: 'm0100', seq: 1, read: true })
  assert.equal(r.value().newerAvailable, true)
  const before = r.queries.length
  await r.live()
  assert.equal(r.queries.length, before)
  r.inquiries.readView(r.thread, { seenId: null, atBottom: true })
  assert.equal(r.marks(), false)
})

test('⑤ the room says the network was the reason, says the person\'s input, and stands at a first unread found late', () => {
  assert.deepEqual(inquiryReadView({ seenId: null, atBottom: true, person: true }), { seenId: null, atBottom: true, person: true })
  assert.deepEqual(inquiryReadView({ seenId: null, atBottom: true }), { seenId: null, atBottom: true })
  assert.throws(() => inquiryReadView({ seenId: null, atBottom: true, person: false }))
  const panel = readFileSync('src/renderer/src/channels/channel-inquiry-panel.tsx', 'utf8')
  assert.match(panel, /\{thread\?\.entryHeld === 'network' && <p className="compose-hint" role="status">\{tr\('안 읽은 메시지를 불러오지 못했습니다\. 연결되면 다시 찾습니다\.'\)\}<\/p>\}/)
  assert.match(panel, /\{ seenId: null, atBottom: end, person: true \}/)
  assert.match(panel, /if \(event\.deltaY > 0 && atEnd\(\)\) say\(true\)/, 'one more step down at the end lets it go')
  assert.match(panel, /entry\.current = \{ id: thread\.entryFound\.id, placed: false \}/)
  // Review 12:1x P2: found late, the room stands under its bar — unless it stands at its read position (no bar there).
  assert.match(panel, /if \(refound\) bar\.current = thread\?\.entryFound\?\.read \? inquiryBarAtEntry\(null, items, openedAt\.current \?\? null\) : null/)
  for (const lang of ['en', 'ru']) assert.ok(JSON.parse(readFileSync(`src/shared/i18n/${lang}.json`, 'utf8'))['안 읽은 메시지를 불러오지 못했습니다. 연결되면 다시 찾습니다.'])
})
