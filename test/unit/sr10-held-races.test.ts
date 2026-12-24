import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { ChannelInquiries } from '../../src/main/accounts/channel-inquiries'
import type { ReadCredentials, WatchEvents } from '../../src/main/network/firestore-rpc'
import { documents, ReadFailure, type FirestoreDocument, type WireObject } from '../../src/main/network/firestore-values'

// Self-review 10 (reports/desktop/2026-11-16-self-review-10.md, two readings of 85c0d18..2cf6a5b): a room holding its
// reading at its end (entryHeld) reads its first unread again once live. F2: the person's move or release did not end a
// read already under way — the window was put around the first unread under them, with no bar. F4: found late, the room
// read with the view of the live page it had shown. F1: a person's input from a window not in front was spent and lost.
// F5: a scroll bar drag past half a second did not count.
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

test('F2: let go while its first unread is looked for — the late read is not put in', async () => {
  const r = rig()
  r.fail(new ReadFailure('network'))
  await r.open()
  r.fail(null)
  const open = r.hold()
  await r.live()
  r.inquiries.readView(r.thread, { seenId: null, atBottom: true, person: true })
  assert.equal(r.value().entryHeld, undefined)
  open(); await r.settle()
  liveShown(r)
})

test('F2: the person moves while the window around it is read — the late read is not put in', async () => {
  const r = rig()
  r.fail(new ReadFailure('network'))
  await r.open()
  r.fail(null)
  const open = r.hold(around)
  await r.live()
  assert.ok(r.queries.some(around), 'the read around is under way')
  r.inquiries.readView(r.thread, { seenId: null, atBottom: false, person: true })
  assert.equal(r.value().entryHeld, 'other')
  open(); await r.settle()
  liveShown(r)
})

test('F4: found late, the room does not read with the view of the live page it showed before', async () => {
  const r = rig()
  r.fail(new ReadFailure('network'))
  await r.open()
  r.inquiries.readView(r.thread, { seenId: 'm0499', atBottom: true })
  r.marks()
  // Messages after m0160 are gone meanwhile: the window around the first unread reaches the newest.
  r.all.splice(160)
  r.fail(null)
  await r.live()
  assert.equal(r.value().entryFound?.id, 'm0101')
  assert.equal(r.value().newerAvailable, false)
  assert.equal(r.marks(), false, 'nothing read until the room says what it shows now')
})

test('F1: a move away counts from a window not in front; letting go does not', async () => {
  const r = rig()
  r.fail(new ReadFailure('network'))
  await r.open()
  r.setFront(false)
  r.inquiries.readView(r.thread, { seenId: null, atBottom: true, person: true })
  assert.equal(r.value().entryHeld, 'network', 'letting go reads: not from a window not in front')
  r.inquiries.readView(r.thread, { seenId: null, atBottom: false, person: true })
  assert.equal(r.value().entryHeld, 'other', 'the person moved: the first unread is not read again under them')
  const panel = readFileSync('src/renderer/src/channels/channel-inquiry-panel.tsx', 'utf8')
  assert.match(panel, /if \(end && \(!document\.hasFocus\(\) \|\| document\.visibilityState !== 'visible'\)\) return/)
})

test('F5: a scroll bar or touch drag counts for as long as it is held', () => {
  const panel = readFileSync('src/renderer/src/channels/channel-inquiry-panel.tsx', 'utf8')
  assert.match(panel, /const scroll = \(\): void => \{ if \(pressing \|\| performance\.now\(\) - input < 500\) say\(atEnd\(\)\) \}/)
  assert.match(panel, /window\.addEventListener\('pointerup', lift\)/)
  assert.match(panel, /window\.addEventListener\('touchend', lift\)/)
})
