import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { ChannelInquiries } from '../../src/main/accounts/channel-inquiries'
import type { ReadCredentials, WatchEvents } from '../../src/main/network/firestore-rpc'
import { documents, ReadFailure, type FirestoreDocument, type WireObject } from '../../src/main/network/firestore-values'

// Self-review 11 (reports/desktop/2026-11-16-self-review-11.md, two readings of 2a57e1d..6988d16) and review 12:1x P2
// (reports/desktop/2026-11-16-idle-wait-auth.md §5).
// F1: main says the person is away only when it changes, so a page that loaded while they were away never heard it.
// F2: a read at the bottom refused as the person went away was never asked again for the same newest message.
// F5b: a move (a search result) while an inquiry room still waited for the page around its first unread left that read
// running; InquiryHistory.around cancels the page under way, so the two reads around cut each other.
// P2: this side's own messages after the read position (the server does not move a sender's read position) filled the
// pages read for the first unread — the room opened at its end with its reading held. tdesktop's sublist opens around its
// inbox read till whatever follows it (data_replies_list.cpp:366-382 · :528-545).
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



test('F1: a page that loads while the person is away hears it', () => {
  const main = readFileSync('src/main/index.ts', 'utf8')
  assert.match(main, /window\.webContents\.on\('did-finish-load', \(\) => \{ emit\(\{ type: 'full-screen', value: window\.isFullScreen\(\) \}\); emit\(\{ type: 'reading-idle', idle: readingIdle\.value \}\);/)
})

test('F2: back from away, a read at the bottom refused meanwhile is asked once more', () => {
  const visible = readFileSync('src/renderer/src/history/visible-read.ts', 'utf8')
  assert.match(visible, /const stopResumed = onReadingResumed\(\(\) => \{ bottomAsked = ''; changed\(\) \}\)/)
})

test('F5b: the person moves while the room still waits for its first unread — that read stops and is not put in', async () => {
  const r = rig()
  const open = r.hold(around)
  await r.open()
  assert.equal(r.value().entryWait, true)
  r.inquiries.readView(r.thread, { seenId: null, atBottom: false, person: true })
  assert.equal(r.value().entryWait, undefined, 'the wait is over')
  assert.equal(r.value().entryEnd, true)
  assert.equal(r.value().entryHeld, 'other')
  open(); await r.settle()
  liveShown(r)
  const inquiries = readFileSync('src/main/accounts/channel-inquiries.ts', 'utf8')
  const jump = inquiries.slice(inquiries.indexOf('async jumpSearch('), inquiries.indexOf('async jumpSearch(') + 400)
  assert.match(jump, /this\.moved\(state\)\n {4}const target = search\.target\(messageId\)/, 'a search result is such a move')
})

// Read to m0100; m0101–m0170 this side's own (70, more than the 3 pages of 20 read for the first unread); the owner's after.
const ownRun = (n: number) => n <= 100 ? n % 2 === 1 : n > 170

test('P2: own messages fill the pages after the read position — the room stands at its read position, no bar, not held', async () => {
  const r = rig(ownRun)
  await r.open()
  assert.equal(r.value().entryWait, undefined)
  assert.equal(r.value().entryHeld, undefined, 'not held at its end')
  assert.deepEqual(r.value().entryFound, { id: 'm0100', seq: 1, read: true })
  assert.ok(r.value().items.some(item => item.id === 'm0100'), 'the window around the read position')
  assert.equal(r.value().newerAvailable, true, 'read down from there')
})

test('P2: the window puts no bar where it stands at the read position', () => {
  const panel = readFileSync('src/renderer/src/channels/channel-inquiry-panel.tsx', 'utf8')
  assert.match(panel, /if \(refound\) bar\.current = thread\?\.entryFound\?\.read \? inquiryBarAtEntry\(null, items, openedAt\.current \?\? null\) : null/)
})
