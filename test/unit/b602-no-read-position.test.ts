import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { HistoryReader } from '../../src/main/accounts/history-reader'
import type { FirestoreReader, WatchEvents } from '../../src/main/network/firestore-rpc'
import { documents, type FirestoreDocument, type ReadDialog } from '../../src/main/network/firestore-values'
import type { ChatMessage } from '../../src/shared/model'
import { noReadPosition } from '../../src/shared/read-receipts'
import { unreadEntry } from '../../src/shared/unread-entry'

// B602 (contracts/B600-B602-read-position-forms.md, review 11-12 08:5x): the three forms of a read position in one rule
// — whole (time, id), time only (time, ''), none (0, ''), TA's Math.max(1, inbox_max) (MessagesStorage.java:9133-9134).
// A room this account has no read position in (a 1:1 it was sent to and never read, a notice, an inquiry) with more
// unread than its first page used to open at the bottom; it now reads around the first message from someone else after
// the room's start. Within the first page the count still picks the message.
const me = 'me', peer = 'peer', base = 1_750_000_000
const message = (index: number, from = peer, extra: Partial<ChatMessage> = {}): ChatMessage => ({
  id: `m${index}`, senderId: from, readEligible: from !== me, system: false,
  position: { seconds: base + index, nanoseconds: 0, id: `m${index}` }, ...extra
} as ChatMessage)
const page = (from: number, to: number, hasMore: boolean, sender = (_index: number) => peer) =>
  ({ messages: Array.from({ length: to - from + 1 }, (_, i) => message(from + i, sender(from + i))), hasMore })

test('no read position, more unread than the page and more history: around, not the bottom', () => {
  assert.deepEqual(unreadEntry(page(21, 100, true), 100, null, me), { kind: 'around' })
  assert.deepEqual(unreadEntry(page(21, 100, true), 100, undefined, me), { kind: 'around' })
})

test('within the first page the count and the start of the room agree for a room never read', () => {
  // A 1:1 this account was sent to and never read: every message is the other person's, the count is all of them.
  for (const [count, more] of [[10, false], [30, false], [10, true]] as const) {
    const opened = page(1, 10, more), byCount = unreadEntry(opened, count, null, me)
    if (!more) assert.deepEqual(byCount, unreadEntry(opened, count, noReadPosition, me), `${count} unread, whole history`)
    assert.equal(byCount.kind, 'message')
  }
  assert.deepEqual(unreadEntry(page(1, 10, false), 10, null, me), { kind: 'message', id: 'm1' })
  // Fewer unread than the page holds: the count, as before (unread-entry.ts) — it is what the server counted.
  assert.deepEqual(unreadEntry(page(1, 10, true), 3, null, me), { kind: 'message', id: 'm8' })
  assert.deepEqual(unreadEntry(page(1, 10, true), 0, null, me), { kind: 'bottom' })
})

test('the page read around from the start opens at its first message from someone else, past my own and service lines', () => {
  const window = { messages: [message(1, me), message(2, peer, { system: true, readEligible: false }), message(3), message(4)], hasMore: false }
  assert.deepEqual(unreadEntry(window, 100, noReadPosition, me), { kind: 'message', id: 'm3' })
  assert.deepEqual(unreadEntry({ messages: [message(1, me), message(2, me)], hasMore: false }, 100, noReadPosition, me), { kind: 'bottom' }, 'none found: the bottom, no divider')
})

test('time only: a message of that same millisecond from someone else is unread (an empty id is before it)', () => {
  const sameMs = { at: (base + 5) * 1000, id: '' }
  assert.deepEqual(unreadEntry({ messages: [message(4), message(5), message(6)], hasMore: true }, 2, sameMs, me), { kind: 'message', id: 'm5' })
})

const chatId = 'chat1'
const dialog = {
  summary: { id: chatId, version: '1:0', kind: 'direct', title: 'peer', participantUids: [me, peer], preview: '', unreadCount: 0, markedUnread: false,
    readPositions: {}, readSync: { status: 'ready' }, pinned: false, pinVersion: '', muted: false, archived: false, top: null },
  cutoff: null, participantNames: { [me]: 'me', [peer]: 'peer' }, accountUid: me
} as unknown as ReadDialog
const doc = (index: number, from = peer): FirestoreDocument => ({
  name: `${documents}/chats/${chatId}/messages/m${index}`, updateTime: { seconds: '1', nanos: 0 },
  fields: { createdAt: { timestampValue: { seconds: String(base + index), nanos: 0 } }, senderId: { stringValue: from }, text: { stringValue: `m${index}` }, type: { stringValue: 'text' }, status: { stringValue: 'sent' } }
} as unknown as FirestoreDocument)
const tick = () => new Promise(resolve => setTimeout(resolve, 0))
async function opened(rows: FirestoreDocument[]) {
  const asked: Record<string, unknown>[] = []
  const reader = {
    watch: (_t: unknown, _s: AbortSignal, events: WatchEvents) => { queueMicrotask(() => { events.snapshot(new Map()); events.state('ready') }); return () => {} },
    query: async (_parent: string, query: Record<string, unknown>) => { asked.push(query); return rows }
  } as unknown as FirestoreReader
  let revision = 0
  const history = new HistoryReader(dialog, reader, () => {}, () => ++revision)
  history.start(); await tick()
  return { history, asked }
}

test('main reads the first unread from the room\'s start; none found → no target (the bottom)', async () => {
  const room = await opened([doc(4), doc(3), doc(2, me), doc(1, me)])
  assert.equal((await room.history.unreadTarget(noReadPosition, me))?.id, 'm3')
  const where = (room.asked[0] as { where: { fieldFilter: { op: string; value: { timestampValue: { seconds: number } } } } }).where.fieldFilter
  assert.equal(where.op, 'GREATER_THAN_OR_EQUAL'); assert.equal(Number(where.value.timestampValue.seconds), 0, 'from the start of time, never an empty id sent to the server')
  const mine = await opened([doc(2, me), doc(1, me)])
  assert.equal(await mine.history.unreadTarget(noReadPosition, me), null)
})

test('the session and the room use the start of the room for no read position', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  const body = session.slice(session.indexOf('  async jumpUnread(chatId: string)'), session.indexOf('  async jumpMessage('))
  assert.match(body, /const cursor = this\.index\.get\(chatId\)!\.summary\.readPositions\[this\.profile\.uid\] \?\? noReadPosition\n/)
  assert.doesNotMatch(body, /if \(!cursor\) return null/)
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  // Review 19:3x ② (B606 #3): a page main read around the read position itself stands there; any other is placed as before.
  assert.match(widget, /const entry = unreadEntry\(next, owner\?\.unreadCount \?\? 0, cursor \?\? noReadPosition, accountUid, owner\?\.postReadMark\)\n(?:\s+\/\/[^\n]*\n)*\s+if \(next\.entry === 'read'\) standAtRead\(next\.focusMessageId!, next\.messages\)\n\s+else openAt\(entry\.kind === 'message' \? entry\.id : null, next\.messages\)/, 'the page around is placed from the same start')
  assert.deepEqual(noReadPosition, { at: 0, id: '' })
})
