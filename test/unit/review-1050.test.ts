import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { ChannelInquiries } from '../../src/main/accounts/channel-inquiries'
import type { ReadCredentials, WatchEvents } from '../../src/main/network/firestore-rpc'
import { documents, ReadFailure, type FirestoreDocument, type WireObject } from '../../src/main/network/firestore-values'

// Review 10:5x (reports/desktop/2026-11-17-contract-inquiry-check.md D-1 · D-2 · D-3, contract inquiry-read-entry-1217 R13 · R3 · R9).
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
type Watch = { target: { query?: { parent?: string }; documents?: { documents: string[] } }; events: WatchEvents; stopped: boolean }
// 600 messages, odd ones the owner's. `read` · `unread`: the room document. A read sent shows as a call to authorize, held
// until `end()` (it then fails, with no network here). `front`: the window in front (canRead).
function rig(read: number, unread: number) {
  const all = Array.from({ length: 600 }, (_, index) => message(index + 1, (index + 1) % 2 === 1))
  const watches: Watch[] = [], queries: WireObject[] = [], calls: Array<(error: Error) => void> = []
  let failing: Error | null = null
  const control = { front: true }
  const credentials: ReadCredentials = { signal: new AbortController().signal,
    authorize: () => new Promise((_done, refuse) => { calls.push(refuse) }) } as unknown as ReadCredentials
  const reader = {
    getDocument: async () => roomDoc(read, unread),
    watch: (target: Watch['target'], _signal: AbortSignal, events: WatchEvents) => { const watch = { target, events, stopped: false }; watches.push(watch); return () => { watch.stopped = true } },
    query: async (_parent: string, query: WireObject) => {
      queries.push(query)
      if (failing) throw failing
      const q = query as { orderBy: [{ direction: string }]; limit: { value: number }; where?: { fieldFilter: { op: string; value: { timestampValue: { seconds: string } } } };
        startAt?: { before: boolean; values: [{ timestampValue: { seconds: string } }, { referenceValue: string }] } }
      const seconds = (doc: FirestoreDocument) => Number(doc.fields.createdAt!.timestampValue!.seconds)
      const compare = (doc: FirestoreDocument, at: number, ref: string) => seconds(doc) - at || (doc.name < ref ? -1 : doc.name > ref ? 1 : 0)
      const ascending = q.orderBy[0].direction === 'ASCENDING', where = q.where?.fieldFilter
      let rows = all.slice(0, 500).filter(doc => !where || (where.op === 'GREATER_THAN' ? seconds(doc) > Number(where.value.timestampValue.seconds) : seconds(doc) >= Number(where.value.timestampValue.seconds)))
      rows = rows.sort((a, b) => compare(a, seconds(b), b.name) * (ascending ? 1 : -1))
      if (q.startAt) {
        const at = Number(q.startAt.values[0].timestampValue.seconds), ref = q.startAt.values[1].referenceValue, before = q.startAt.before
        rows = rows.filter(doc => { const ahead = compare(doc, at, ref) * (ascending ? 1 : -1); return before ? ahead >= 0 : ahead > 0 })
      }
      return rows.slice(0, q.limit.value)
    },
  }
  const sent: string[] = []
  const inquiries = new ChannelInquiries('me', credentials, () => {}, () => ({ authorName: '나', authorPhotoURL: null }), () => control.front, () => {},
    async request => { sent.push(request.id) }, async () => {})
  ;(inquiries as unknown as { reader: unknown }).reader = reader
  const thread = { requestId: '3f2504e0-4f89-41d3-9a0c-0305e82c3301', inquiryId }
  const tails = () => watches.filter(watch => watch.target.query?.parent === room)
  const roomWatch = () => watches.filter(watch => (watch.target as { documents?: { documents: string[] } }).documents?.documents[0] === room).at(-1)!
  const settle = async () => { for (let turn = 0; turn < 12; turn++) await new Promise(resolve => setImmediate(resolve)) }
  // The live page: the newest 300 up to message `last`.
  const page = async (last: number) => { tails().at(-1)!.events.snapshot(new Map(all.slice(last - 300, last).map(doc => [doc.name, doc]))); await settle() }
  const open = async () => { inquiries.openThread(thread); await settle(); await page(500) }
  const live = () => { tails().at(-1)!.events.state('ready') }
  const roomSnapshot = (doc: FirestoreDocument) => { roomWatch().events.snapshot(new Map([[room, doc]])) }
  // The read on its way ends (refused: no network here).
  const end = async () => { calls.shift()!(new Error('offline')); await settle() }
  type Shown = { entryWait?: true; entryEnd?: true; entryHeld?: string }
  const value = () => inquiries.snapshot!.thread! as unknown as Shown
  return { inquiries, thread, open, page, end, settle, value, calls, queries, sent, control, live, roomSnapshot, fail: (error: Error | null) => { failing = error } }
}

// D-1: the room decided and sent its read in one place. A read decided in front while the one before it was on its way
// waited for that one, then for the window again — behind by then, it was not sent until the person came back.
test('D-1 a read decided in front while the one before is on its way is sent when that one ends, the window behind by then', async () => {
  const r = rig(498, 1)
  await r.open()
  r.inquiries.readView(r.thread, { seenId: null, atBottom: true })
  await r.settle()
  assert.equal(r.calls.length, 1, 'the end read: on its way')
  await r.page(501)
  r.control.front = false
  await r.end()
  assert.equal(r.calls.length, 1, 'the message that came in front is sent though the window left')
})

test('D-1 a message that comes with the window behind is not read by it', async () => {
  const r = rig(498, 1)
  await r.open()
  r.inquiries.readView(r.thread, { seenId: null, atBottom: true })
  await r.settle()
  r.control.front = false
  await r.page(501)
  await r.end()
  assert.equal(r.calls.length, 0, 'decided behind: nothing')
})

// D-2: the read around the first unread failed for a reason other than the network — the room held its reading at its
// end and said nothing. Now it says the unread could not be loaded; it does not read around again (it would fail again).
test('D-2 a read around refused (not the network) holds and says so; not read again; the person at the end lets it go', async () => {
  for (const code of ['data', 'permission', 'index'] as const) {
    const r = rig(100, 200)
    r.fail(new ReadFailure(code))
    await r.open()
    assert.equal(r.value().entryEnd, true)
    assert.equal(r.value().entryHeld, 'failed', code)
    const asked = r.queries.length
    r.fail(null)
    await r.page(500)
    assert.equal(r.queries.length, asked, 'not read around again')
    r.inquiries.readView(r.thread, { seenId: null, atBottom: true })
    await r.settle()
    assert.equal(r.calls.length, 0, 'held: nothing read')
    r.inquiries.readView(r.thread, { seenId: null, atBottom: true, person: true })
    await r.settle()
    assert.equal(r.value().entryHeld, undefined)
    assert.equal(r.calls.length, 1, 'let go: read to its end')
  }
  const panel = readFileSync('src/renderer/src/channels/channel-inquiry-panel.tsx', 'utf8')
  assert.match(panel, /\{thread\?\.entryHeld === 'failed' && <p className="compose-hint" role="status">\{tr\('안 읽은 메시지를 불러오지 못했습니다\.'\)\}<\/p>\}/)
  for (const lang of ['en', 'ru']) assert.ok(JSON.parse(readFileSync(`src/shared/i18n/${lang}.json`, 'utf8'))['안 읽은 메시지를 불러오지 못했습니다.'], lang)
})

// D-3: a forward into the open room is a send — it lets the room's hold go, as a send from it does.
test('D-3 a forward into the open room lets its hold go', async () => {
  const r = rig(100, 200)
  r.fail(new ReadFailure('network'))
  await r.open()
  assert.equal(r.value().entryHeld, 'network')
  r.inquiries.readView(r.thread, { seenId: null, atBottom: true })
  await r.settle()
  assert.equal(r.calls.length, 0, 'held: the end shown is not read')
  await r.inquiries.deliverForward(inquiryId, { kind: 'text', text: '전달' }, () => {}, {} as never)
  assert.equal(r.sent.length, 1)
  assert.equal(r.value().entryHeld, undefined)
  await r.settle()
  assert.equal(r.calls.length, 1, 'read to its end')
})

// Self-review 18 F1: a later view further up (the person scrolled while the read was on its way) does not replace the read
// decided after it — a read only goes forward.
test('SR18 F1 the read decided stays the furthest one decided in front', async () => {
  const r = rig(498, 1)
  await r.open()
  r.inquiries.readView(r.thread, { seenId: null, atBottom: true })
  await r.settle()
  await r.page(501)
  const inner = (r.inquiries as unknown as { thread: { decided?: { id: string } } }).thread
  assert.equal(inner.decided?.id, 'm0501')
  // m0499: after the read position (m0498), before the one decided — a read of its own, not covered.
  r.inquiries.readView(r.thread, { seenId: 'm0499', atBottom: false })
  await r.settle()
  assert.equal(inner.decided?.id, 'm0501', 'not moved back to the message further up')
})

// Self-review 18 F3: the refusal's notice goes with a move (as the network's does) and when nothing is unread any more.
test('SR18 F3 a refusal\'s notice goes with the person\'s move up and with nothing unread any more; the hold stays', async () => {
  const moved = rig(100, 200)
  moved.fail(new ReadFailure('data'))
  await moved.open()
  assert.equal(moved.value().entryHeld, 'failed')
  moved.inquiries.readView(moved.thread, { seenId: 'm0480', atBottom: false, person: true })
  await moved.settle()
  assert.equal(moved.value().entryHeld, 'other')
  const read = rig(100, 200)
  read.fail(new ReadFailure('data'))
  await read.open()
  assert.equal(read.value().entryHeld, 'failed')
  read.roomSnapshot(roomDoc(500, 0))
  await read.settle()
  assert.equal(read.value().entryHeld, 'other', 'read elsewhere: no notice')
})

// D-2 by the retry: the read around met no network, and once live it was refused.
test('D-2 a read around tried again once live and then refused says so', async () => {
  const r = rig(100, 200)
  r.fail(new ReadFailure('network'))
  await r.open()
  assert.equal(r.value().entryHeld, 'network')
  r.fail(new ReadFailure('permission'))
  r.live()
  await r.settle()
  assert.equal(r.value().entryHeld, 'failed')
})

// Self-review 18 F4: an album forwarded into the open room whose second part fails has sent its first — the hold goes.
test('SR18 F4 an album forward that fails part way still lets the open room\'s hold go', async () => {
  const r = rig(100, 200)
  r.fail(new ReadFailure('network'))
  await r.open()
  assert.equal(r.value().entryHeld, 'network')
  const media = { kind: 'image', metadata: {}, caption: '', isSilent: false, blind: false,
    parts: [{ bytes: new Uint8Array([1, 2, 3]), extension: 'jpg', name: 'a.jpg' }, { bytes: new Uint8Array([4]), extension: 'jpg', name: 'b.jpg' }] }
  // The original is let go of after the first part.
  await assert.rejects(r.inquiries.deliverForward(inquiryId, { kind: 'media', media } as never, () => { if (r.sent.length) throw new Error('gone') }, {} as never))
  assert.equal(r.sent.length, 1, 'the first part was put in')
  assert.equal(r.value().entryHeld, undefined)
})
