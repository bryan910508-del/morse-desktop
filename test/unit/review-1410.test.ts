import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ChannelInquiries } from '../../src/main/accounts/channel-inquiries'
import type { ReadCredentials, WatchEvents } from '../../src/main/network/firestore-rpc'
import { documents, ReadFailure, type FirestoreDocument, type WireObject } from '../../src/main/network/firestore-values'

// Review 14:1x (Android cross-check reports/android/2026-11-17-cross-desktop.md D1, contract R5): an unlock whose room read met
// no network opened the room from the list's copy and put a 'network' hold and a late entry over whatever the visit had —
// a hold the person chose ('other'), an entry already placed or let go. Once the network came, the late entry moved the room
// to its first unread and read on, though the person had not chosen the end. The entry is the visit's: only one still being
// decided at the unlock (none yet, or what lockEntry left 'waiting' · 'network') is decided late.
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
type Watch = { target: { query?: { parent?: string }; documents?: { documents: string[] } }; events: WatchEvents; stopped: boolean }
// 500 messages, odd ones the owner's; the newest 300 are the live page. `queries`: how a one-time read answers.
function rig(opened: () => Promise<FirestoreDocument | null>, listed: FirestoreDocument | null = null) {
  const all = Array.from({ length: 500 }, (_, index) => message(index + 1, (index + 1) % 2 === 1))
  const watches: Watch[] = []
  const control = { queries: 'answer' as 'answer' | 'network' | 'hang' }
  const reader = {
    getDocument: async () => opened(),
    watch: (target: Watch['target'], _signal: AbortSignal, events: WatchEvents) => { const watch = { target, events, stopped: false }; watches.push(watch); return () => { watch.stopped = true } },
    query: async (_parent: string, query: WireObject) => {
      if (control.queries === 'network') throw new ReadFailure('network')
      if (control.queries === 'hang') return new Promise<never>(() => {})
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
  type Shown = { status: string; entryWait?: true; entryEnd?: true; entryHeld?: string; entryFound?: { id: string; seq: number } }
  const value = () => inquiries.snapshot!.thread! as unknown as Shown
  const tailNow = async () => { const tail = tails().at(-1)!; tail.events.snapshot(new Map(all.slice(-300).map(doc => [doc.name, doc]))); tail.events.state('ready'); await settle() }
  const state = () => (inquiries as unknown as { thread: { history?: { nextLive: () => Promise<void> } } }).thread
  return { inquiries, thread, tails, roomWatch, tailNow, settle, value, control, state, watches }
}

// A room whose first unread is above its live page, and a room document that can fail for the network.
function open(read: number, unread: number) {
  const room = { state: 'answer' as 'answer' | 'network' }
  const r = rig(async () => { if (room.state === 'network') throw new ReadFailure('network'); return roomDoc(read, unread) }, roomDoc(read, unread))
  return { ...r, room }
}
const unlockOffline = async (r: ReturnType<typeof open>, read: number, unread: number) => {
  r.room.state = 'network'
  r.inquiries.setLocked(true); await r.settle()
  r.inquiries.setLocked(false); await r.settle(); await r.tailNow()
  r.room.state = 'answer'; r.control.queries = 'answer'
  r.roomWatch()!.events.snapshot(new Map([[room, roomDoc(read, unread)]]))
  await r.settle()
}

test('(1) a hold the person chose stays through a lock and an unlock opened from the list\'s copy; the room does not move', async () => {
  const r = open(100, 200)
  r.control.queries = 'hang'
  r.inquiries.openThread(r.thread); await r.settle(); await r.tailNow()
  assert.equal(r.value().entryWait, true)
  r.inquiries.readView(r.thread, { seenId: 'm0450', atBottom: false, person: true }); await r.settle()
  assert.equal(r.value().entryHeld, 'other')
  await unlockOffline(r, 100, 200)
  assert.equal(r.value().entryHeld, 'other', 'still the person\'s')
  assert.equal(r.value().entryFound, undefined, 'not moved to the first unread')
})

test('(2) an entry already placed gets no hold and no move from an unlock opened from the list\'s copy', async () => {
  const r = open(480, 10)
  r.inquiries.openThread(r.thread); await r.settle(); await r.tailNow()
  assert.equal(r.value().entryWait, undefined)
  assert.equal(r.value().entryHeld, undefined, 'placed on its live page')
  await unlockOffline(r, 480, 10)
  assert.equal(r.value().entryHeld, undefined, 'no hold')
  assert.equal(r.value().entryFound, undefined, 'not moved')
})

test('(3) an entry still being decided at the lock is decided late after an unlock opened from the list\'s copy', async () => {
  const r = open(100, 200)
  r.control.queries = 'hang'
  r.inquiries.openThread(r.thread); await r.settle(); await r.tailNow()
  assert.equal(r.value().entryWait, true)
  await unlockOffline(r, 100, 200)
  assert.equal(r.value().entryHeld, undefined)
  assert.equal(r.value().entryFound?.id, 'm0101', 'the first unread after the read position')
})

// Self-review 20 #2: a first visit opened from the list's copy (its entry never decided) is held and decided late — the
// clause `!entryChecked` — on the room's own answer.
test('(4) a first visit opened from the list\'s copy is held for the network and decided on the room\'s answer', async () => {
  const r = open(100, 200)
  r.room.state = 'network'
  r.inquiries.openThread(r.thread); await r.settle()
  assert.equal(r.value().entryHeld, 'network', 'held: the entry is not decided from the copy')
  await r.tailNow()
  r.room.state = 'answer'
  r.roomWatch()!.events.snapshot(new Map([[room, roomDoc(100, 200)]]))
  await r.settle()
  assert.equal(r.value().entryHeld, undefined)
  assert.equal(r.value().entryFound?.id, 'm0101')
})

// Self-review 20 #1: an entry kept through a late start keeps the read position it knew — not the copy's null, which would let
// a view further up than the server's read position be read until the room's own answer comes.
test('(5) an entry kept through an unlock opened from the list\'s copy keeps the read position it knew', async () => {
  const r = open(480, 10)
  r.inquiries.openThread(r.thread); await r.settle(); await r.tailNow()
  const before = (r.inquiries.snapshot!.thread! as unknown as { readTill: unknown }).readTill
  assert.ok(before, 'known on open')
  r.room.state = 'network'
  r.inquiries.setLocked(true); await r.settle()
  r.inquiries.setLocked(false); await r.settle(); await r.tailNow()
  assert.deepEqual((r.inquiries.snapshot!.thread! as unknown as { readTill: unknown }).readTill, before)
})
