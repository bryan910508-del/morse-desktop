import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { ChannelInquiries } from '../../src/main/accounts/channel-inquiries'
import type { ReadCredentials, WatchEvents } from '../../src/main/network/firestore-rpc'
import { documents, ReadFailure, type FirestoreDocument, type WireObject } from '../../src/main/network/firestore-values'

// Self-review 16 (reports/desktop/2026-11-16-self-review-16.md): the day's mechanisms meeting in one visit.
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

// F1: a room opened from the list's copy whose own answer came before its live page, then a lock (the app's, the screen's,
// sleep) — the late entry waited on the closed history, whose nextLive answers at once, again and again: the main process
// never did anything else. Counted here, cut at 20.
test('F1 a late room locked before its live page is current: the entry does not wait on the closed history again and again', async () => {
  const r = rig(async () => { throw new ReadFailure('network') }, roomDoc(100, 200))
  r.inquiries.openThread(r.thread); await r.settle()
  assert.equal(r.value().entryHeld, 'network')
  r.roomWatch()!.events.snapshot(new Map([[room, roomDoc(100, 200)]]))
  await r.settle()
  const history = r.state().history!
  let asked = 0
  const live = history.nextLive.bind(history)
  history.nextLive = () => (++asked > 20 ? new Promise<void>(() => {}) : live())
  r.inquiries.setLocked(true)
  await r.settle()
  assert.equal(asked, 0, 'the closed history is not waited on')
  assert.equal(r.roomWatch()!.stopped, true, 'the room\'s own watch goes with the lock')
})

// F2: a lock while the room's entry is still being decided — waiting for the network, or the read around under way. The
// read answered from the closed history (nothing there) and the room stayed held for good ('other'). Decided again after
// the unlock, on the room's own answer.
test('F2 the entry waiting for the network when the lock comes is decided again after the unlock', async () => {
  const r = rig(async () => roomDoc(100, 200))
  r.control.queries = 'network'
  r.inquiries.openThread(r.thread); await r.settle(); await r.tailNow()
  assert.equal(r.value().entryHeld, 'network', 'the read around met no network')
  r.control.queries = 'answer'
  r.inquiries.setLocked(true); await r.settle()
  assert.equal(r.value().entryHeld, 'network', 'not let go for good by the lock')
  r.inquiries.setLocked(false); await r.settle(); await r.tailNow()
  r.roomWatch()!.events.snapshot(new Map([[room, roomDoc(100, 200)]]))
  await r.settle()
  assert.equal(r.value().entryHeld, undefined)
  assert.equal(r.value().entryFound?.id, 'm0101', 'the first unread after the read position, under its bar')
})

test('F2 the read around under way when the lock comes: the end, held quietly, then the first unread after the unlock', async () => {
  const r = rig(async () => roomDoc(100, 200))
  r.control.queries = 'hang'
  r.inquiries.openThread(r.thread); await r.settle(); await r.tailNow()
  assert.equal(r.value().entryWait, true, 'waiting for the page around the first unread')
  r.inquiries.setLocked(true); await r.settle()
  assert.equal(r.value().entryWait, undefined)
  assert.equal(r.value().entryEnd, true)
  assert.equal(r.value().entryHeld, 'waiting', 'held, nothing said')
  r.control.queries = 'answer'
  r.inquiries.setLocked(false); await r.settle(); await r.tailNow()
  r.roomWatch()!.events.snapshot(new Map([[room, roomDoc(100, 200)]]))
  await r.settle()
  assert.equal(r.value().entryHeld, undefined)
  assert.equal(r.value().entryFound?.id, 'm0101')
})

// F3: while main still decides (held 'waiting' or 'network'), the window put a bar over a message that came with the
// window not read, which then moved to the first unread found (or went and came back with the read position's entry).
test('F3 no bar while main still decides where the first unread is', () => {
  const panel = readFileSync('src/renderer/src/channels/channel-inquiry-panel.tsx', 'utf8')
  assert.match(panel, /const deciding = thread\?\.entryHeld === 'waiting' \|\| thread\?\.entryHeld === 'network'\n\s+if \(bar\.current && shownReady && thread && !deciding\) \{/)
})

// F5: a chat with no read position whose first pages hold none of the other side's messages while it still counts unread
// opened at its end (the end's bottom read read the unread above it) — the network wait went to its start.
test('F5 a chat with no read position goes to its start as the network wait does', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  const body = session.slice(session.indexOf('  async jumpUnread(chatId: string)'), session.indexOf('  async jumpMessage('))
  assert.match(body, /if \(!target && stillUnread\(\)\) \{/)
  assert.doesNotMatch(body, /cursor\.id && stillUnread/)
})
