import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { ChannelInquiries, inquiryReadTarget } from '../../src/main/accounts/channel-inquiries'
import type { ReadCredentials, WatchEvents } from '../../src/main/network/firestore-rpc'
import { documents, ReadFailure, type FirestoreDocument, type WireObject } from '../../src/main/network/firestore-values'
import { reachability } from '../../src/main/network/reachability'
import { inquiryFirstUnread } from '../../src/renderer/src/channels/inquiry-entry'
import type { InquiryMessageItem } from '../../src/shared/channel-inquiries'

// Review 18:1x (reports/desktop/2026-11-16-1744-send-read-entry.md): one rule for the three apps.
const credentials: ReadCredentials = { signal: new AbortController().signal, authorize: async () => { throw new Error('offline') } }
const inquiryId = 'ch-a_me', room = `${documents}/channelInquiries/${inquiryId}`
const base = 1_790_000_000
const name = (n: number) => `m${String(n).padStart(4, '0')}`
const message = (n: number, owner: boolean): FirestoreDocument => ({
  name: `${room}/messages/${name(n)}`, updateTime: { seconds: String(base + n), nanos: 0 }, createTime: { seconds: String(base + n), nanos: 0 },
  fields: { senderId: { stringValue: owner ? 'owner1' : 'me' }, senderType: { stringValue: owner ? 'owner' : 'subscriber' }, type: { stringValue: 'text' },
    text: { stringValue: `글 ${n}` }, createdAt: { timestampValue: { seconds: String(base + n), nanos: 0 } } } } as unknown as FirestoreDocument)
const roomDoc = (read: number | null, unread: number): FirestoreDocument => ({ name: room, updateTime: { seconds: String(base), nanos: 0 }, createTime: { seconds: String(base), nanos: 0 },
  fields: { channelOwnerId: { stringValue: 'owner1' }, subscriberId: { stringValue: 'me' }, channelId: { stringValue: 'ch-a' }, channelName: { stringValue: '채널' },
    unreadForSubscriber: { integerValue: String(unread) },
    ...(read === null ? {} : {
      lastReadAt: { mapValue: { fields: { me: { timestampValue: { seconds: String(base + read), nanos: 0 } } } } },
      lastReadMessageId: { mapValue: { fields: { me: { stringValue: name(read) } } } } }) } } as unknown as FirestoreDocument)
type Watch = { target: { query?: { parent?: string }; documents?: { documents: string[] } }; events: WatchEvents; stopped: boolean }
// 500 messages, odd ones the owner's; the newest 300 are the live page. `opened`: how the room's own read answers.
function rig(opened: () => Promise<FirestoreDocument | null>, listed: FirestoreDocument | null = null) {
  const all = Array.from({ length: 500 }, (_, index) => message(index + 1, (index + 1) % 2 === 1))
  const watches: Watch[] = []
  let reads = 0
  const reader = {
    getDocument: async () => { reads += 1; return opened() },
    watch: (target: Watch['target'], _signal: AbortSignal, events: WatchEvents) => { const watch = { target, events, stopped: false }; watches.push(watch); return () => { watch.stopped = true } },
    query: async (_parent: string, query: WireObject) => {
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
  const inquiries = new ChannelInquiries('me', credentials, () => {}, () => ({ authorName: '나', authorPhotoURL: null }), () => true, () => {},
    async () => {}, async () => {}, undefined, undefined, () => false, () => listed)
  ;(inquiries as unknown as { reader: unknown }).reader = reader
  const thread = { requestId: '3f2504e0-4f89-41d3-9a0c-0305e82c3301', inquiryId }
  const tails = () => watches.filter(watch => watch.target.query?.parent === room)
  const roomWatch = () => watches.filter(watch => watch.target.documents?.documents[0] === room).at(-1)
  const settle = async () => { for (let turn = 0; turn < 12; turn++) await new Promise(resolve => setImmediate(resolve)) }
  type Shown = { status: string; message: string; entryWait?: true; entryEnd?: true; entryHeld?: string; entryFound?: { id: string; seq: number }; readTill: unknown; items: Array<{ id: string }> }
  const value = () => inquiries.snapshot!.thread! as unknown as Shown
  const open = async () => {
    inquiries.openThread(thread)
    await settle()
    const tail = tails().at(-1)
    if (tail) { tail.events.snapshot(new Map(all.slice(-300).map(doc => [doc.name, doc]))); tail.events.state('ready'); await settle() }
  }
  // The live page of a room started again (an unlock): its first snapshot, current.
  const tailNow = async () => { const tail = tails().at(-1)!; tail.events.snapshot(new Map(all.slice(-300).map(doc => [doc.name, doc]))); tail.events.state('ready'); await settle() }
  return { inquiries, thread, tails, roomWatch, open, tailNow, settle, value, reads: () => reads }
}

// (가) Telegram Android reads a thread or a monoforum past its read position whether the message is outgoing or not
// (ChatActivity :16184-16186 @f2908b14); the room did not count this side's own messages, so a room read at its end after
// this side's own message kept its read position below it.
test('(가) the room is read to this side\'s own newest at its end, and to its own message on screen', () => {
  const doc = (id: string, at: number, sender: string) => ({ name: `${room}/messages/${id}`,
    fields: { senderId: { stringValue: sender }, createdAt: { timestampValue: { seconds: String(base + at), nanos: 0 } } } }) as unknown as FirestoreDocument
  const rows = [doc('a1', 1, 'owner1'), doc('mine', 2, 'me')]
  const a1 = inquiryReadTarget(rows, 'me', { seenId: 'a1', atBottom: false }, null)
  assert.equal(inquiryReadTarget(rows, 'me', { seenId: null, atBottom: true }, a1)?.id, 'mine', 'at its end after its own message: to it')
  assert.equal(inquiryReadTarget(rows, 'me', { seenId: 'mine', atBottom: false }, null)?.id, 'mine', 'its own on screen')
})

test('(가) a message on its way is not read to; once the server has it, the room at its end is read to it', () => {
  const doc = (id: string, at: number, sender: string) => ({ name: `${room}/messages/${id}`, updateTime: { seconds: '1', nanos: 0 },
    fields: { senderId: { stringValue: sender }, createdAt: { timestampValue: { seconds: String(base + at), nanos: 0 } }, text: { stringValue: id }, type: { stringValue: 'text' } } }) as unknown as FirestoreDocument
  const inquiries = new ChannelInquiries('me', { signal: new AbortController().signal, authorize: () => new Promise(() => {}) } as never, () => {},
    () => ({ authorName: '나', authorPhotoURL: null }), () => true, () => {}, async () => {}, async () => {}, undefined, undefined, () => false)
  const thread = { request: { requestId: 'r1', inquiryId }, rows: new Map([doc('a1', 1, 'owner1')].map(row => [row.name, row])),
    view: { seenId: 'a1', atBottom: true }, marked: { at: (base + 1) * 1000, id: 'a1' }, sending: null as unknown }
  ;(inquiries as unknown as { thread: typeof thread }).thread = thread
  inquiries.activity()
  assert.equal(thread.sending !== null, false, 'sending: the server has no new message yet — the read position stays')
  const mine = doc('mine', 2, 'me'); thread.rows.set(mine.name, mine)
  inquiries.activity()
  assert.equal(thread.sending !== null, true, 'its own message acknowledged at the end: read to it')
})

test('(가) the window says its own message is on screen; a chat reads as before', () => {
  const panel = readFileSync('src/renderer/src/channels/channel-inquiry-panel.tsx', 'utf8')
  assert.match(panel, /if \(!item \|\| item\.system \|\| !bubble\) continue/)
  const visible = readFileSync('src/renderer/src/history/visible-read.ts', 'utf8')
  assert.match(visible, /if \(!message \|\| !message\.readEligible \|\| message\.senderId === view\.accountUid\) continue/, 'a chat: no change')
})

// D2: a chat's tail held for the #5-D wait (B617) was let go only by the person's input on the list; a send from the
// composer left it held, so nothing was read after it. The send is the person choosing the end (an inquiry room, 08:1x Q1).
test('D2: a send from the composer lets the chat\'s held unread tail go, as the person\'s own scrolling does', () => {
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(widget, /    sentRelease\.current = release\n/)
  assert.match(widget, /return \(\) => \{ sentRelease\.current = null; for \(const name of events\) element\.removeEventListener\(name, release\) \}/)
  // SR16 G (send-cuts-unread-jump.test.ts): a first jump still on its way is dropped first, and the newest window asked for.
  assert.match(widget, /onSent=\{\(\) => \{ const cut = cutEntryJump\(\); sentRelease\.current\?\.\(\); bottom\.current = true; if \(cut \|\| current\.current\.newerAvailable\) void jumpLatest\(cut\) \}\}/)
})

// ③: the room's own read failing for the network left «문의를 열지 못했습니다» and nothing came back by itself.
test('③ the room\'s read meets no network: from the list\'s copy its end is drawn, held; its own answer then finds the first unread', async () => {
  const r = rig(async () => { throw new ReadFailure('network') }, roomDoc(100, 200))
  await r.open()
  assert.equal(r.value().status, 'ready', 'drawn from the list\'s copy')
  assert.equal(r.value().entryHeld, 'network', 'held, the network said')
  assert.equal(r.value().readTill, null, 'the copy\'s read position is not used')
  r.roomWatch()!.events.snapshot(new Map([[room, roomDoc(100, 200)]]))
  await r.settle()
  assert.equal(r.value().entryHeld, undefined)
  assert.equal(r.value().entryFound?.id, 'm0101', 'the first unread after the room\'s own read position')
})

// Self-review 13 #8: a first unread the live page holds stands under its bar as an open puts it (read position, count) —
// no read around.
test('③ the room\'s own answer puts the first unread on the live page: there, under its bar, nothing read around', async () => {
  const r = rig(async () => { throw new ReadFailure('network') }, roomDoc(100, 200))
  await r.open()
  r.roomWatch()!.events.snapshot(new Map([[room, roomDoc(450, 25)]]))
  await r.settle()
  assert.equal(r.value().entryHeld, undefined)
  assert.equal(r.value().entryFound?.id, 'm0451')
  assert.equal(r.value().items[0]!.id, 'm0201', 'the live page stays')
})

// Self-review 13 #3: opened from the copy, locked and unlocked before the room's watch answered — the room's own document
// now; the hold still goes once its watch answers.
test('③ a room started again (a lock) before its own answer still lets the hold go when that answer comes', async () => {
  let answer: () => Promise<FirestoreDocument | null> = async () => { throw new ReadFailure('network') }
  const r = rig(() => answer(), roomDoc(100, 200))
  await r.open()
  answer = async () => roomDoc(100, 200)
  r.inquiries.setLocked(true); r.inquiries.setLocked(false)
  await r.settle(); await r.tailNow()
  assert.equal(r.reads(), 2)
  r.roomWatch()!.events.snapshot(new Map([[room, roomDoc(500, 0)]]))
  await r.settle()
  assert.equal(r.value().entryHeld, undefined, 'not held for a network nothing waits for')
  const source = readFileSync('src/main/accounts/channel-inquiries.ts', 'utf8')
  assert.match(source, /if \(this\.locked \|\| this\.closed\) return\n(?:\s*\/\/[^\n]*\n)*\s*state\.reopen\?\.\(\); state\.reopen = undefined/, 'a start drops a reopen still waiting (#2)')
})

test('③ nothing unread in the room\'s own answer: the hold goes', async () => {
  const r = rig(async () => { throw new ReadFailure('network') }, roomDoc(100, 200))
  await r.open()
  r.roomWatch()!.events.snapshot(new Map([[room, roomDoc(500, 0)]]))
  await r.settle()
  assert.equal(r.value().entryHeld, undefined)
  assert.equal(r.value().entryFound, undefined)
})

test('③ no copy in the list: the notice, then the room opens again by itself when the network is back; a refusal does not', async () => {
  let answer: () => Promise<FirestoreDocument | null> = async () => { throw new ReadFailure('network') }
  const r = rig(() => answer())
  await r.open()
  assert.equal(r.value().status, 'error')
  // #479: the messages listen starts with the room's read and ends with it here — nothing left listening, nothing shown
  // without the room's cutoff.
  assert.ok(r.tails().every(watch => watch.stopped), 'nothing left listening without the room\'s cutoff')
  assert.equal((r.value() as unknown as { items: unknown[] }).items.length, 0)
  answer = async () => roomDoc(500, 0)
  reachability.returned('test')
  await r.settle()
  assert.equal(r.reads(), 2, 'opened again once the network is back')
  assert.notEqual(r.value().status, 'error')
  const refused = rig(async () => { throw new ReadFailure('permission') }, roomDoc(100, 200))
  await refused.open()
  assert.equal(refused.value().status, 'error', 'a refusal is the notice, list copy or not')
  reachability.returned('test')
  await refused.settle()
  assert.equal(refused.reads(), 1)
})

// (마): a room the server answered with no read position of this account's own, counting unread messages, opened at its
// end with no bar (self-review 6 F4); a chat with no read position opens at its first unread (B602), as iOS and Android do.
test('(마) never read here, 40 unread: the bar over the other side\'s first message', () => {
  const item = (id: string, at: number, own = false) => ({ id, own, system: false, createdAt: base * 1000 + at }) as unknown as InquiryMessageItem
  const items = Array.from({ length: 40 }, (_, index) => item(`o${index}`, index * 2)).concat([item('mine', 1, true)])
    .sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0))
  assert.equal(inquiryFirstUnread(items, null, 40), 'o0')
})

// Self-review 13 #1: the count bounds it — the live page holds the first unread when it has as many of the other side's
// messages as the room counts unread; only more than that is read from the beginning.
test('(마) never read here: the count on the live page decides; more unread than it holds reads from the beginning', async () => {
  const few = rig(async () => roomDoc(null, 40))
  await few.open()
  assert.equal(few.value().entryWait, undefined)
  assert.equal(few.value().items[0]!.id, 'm0201', 'the live page: its 150 from the other side cover the 40 unread')
  const many = rig(async () => roomDoc(null, 240))
  await many.open()
  assert.equal(many.value().entryWait, undefined)
  assert.ok(many.value().items.some(row => row.id === 'm0001'), 'read around the other side\'s first message')
})
