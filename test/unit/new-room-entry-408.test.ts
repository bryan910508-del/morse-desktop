import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { ChatMessage, DialogSummary } from '../../src/shared/model'
import { unreadEntry } from '../../src/shared/unread-entry'

// backlog #408 (review 12-20 14:5x): a room this account never read (no read position) whose list row is behind — back from
// offline, opened before the list has caught up — says 0 unread, and opened at its bottom past everything that had come. The
// row's count covers its own newest line only (the same room document); what the page holds after that line is not counted
// yet. tdesktop counts each message as it adds it (History::newItemAdded → setUnreadCount(+1), history.cpp:1719-1727), so
// the two never part there. B610-D is the same for a room with a read position.
const me = 'me', peer = 'peer', base = 1_750_000_000
const message = (index: number, from = peer, extra: Partial<ChatMessage> = {}): ChatMessage => ({
  id: `m${index}`, senderId: from, readEligible: from !== me, system: false, position: { seconds: base + index, nanoseconds: 0, id: `m${index}` }, ...extra } as ChatMessage)
const page = (from: number, to: number, hasMore: boolean) => ({ messages: Array.from({ length: to - from + 1 }, (_, i) => message(from + i)), hasMore })
// The row's newest line, as the list has it (its time carries the room's id — model.ts compareTop).
const top = (index: number): Pick<DialogSummary, 'top' | 'topMessageId'> => ({ top: { seconds: base + index, nanoseconds: 0, id: 'room' }, topMessageId: `m${index}` })

test('#408 never read, the row says 0 and is behind: the first message after the row\'s line is the first unread', () => {
  assert.deepEqual(unreadEntry(page(1, 40, false), 0, null, me, null, top(5)), { kind: 'message', id: 'm6' })
  assert.deepEqual(unreadEntry(page(1, 40, true), 0, undefined, me, null, top(5)), { kind: 'message', id: 'm6' })
  assert.deepEqual(unreadEntry(page(1, 3, false), 0, null, me, null, { top: null }), { kind: 'message', id: 'm1' }, 'a room with no line yet')
})

test('#408 my own messages and lines the server does not count are passed over', () => {
  const messages = [message(1), message(2, me), message(3, peer, { system: true, readEligible: false }), message(4), message(5)]
  assert.deepEqual(unreadEntry({ messages, hasMore: false }, 0, null, me, null, top(1)), { kind: 'message', id: 'm4' })
  assert.deepEqual(unreadEntry({ messages: messages.slice(0, 3), hasMore: false }, 0, null, me, null, top(1)), { kind: 'bottom' })
})

test('#408 a page that does not reach back to the row\'s line starts at its own first unread, not at the room\'s start', () => {
  assert.deepEqual(unreadEntry(page(21, 100, true), 0, null, me, null, top(5)), { kind: 'message', id: 'm21' })
})

test('#408 a row that is up to date with 0 stays at the bottom: a member just added has read nothing of the old talk', () => {
  assert.deepEqual(unreadEntry(page(1, 40, true), 0, null, me, null, top(40)), { kind: 'bottom' })
  assert.deepEqual(unreadEntry(page(1, 40, true), 0, null, me), { kind: 'bottom' }, 'a row not known says nothing')
  assert.deepEqual(unreadEntry(page(1, 10, true), 3, null, me, null, top(10)), { kind: 'message', id: 'm8' }, 'a count stays the count (B602)')
})

test('#408 the window decides with the row\'s own line, at the first page and at the look again', () => {
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.equal(widget.split('unreadEntry(next, owner?.unreadCount ?? 0, owner?.readPositions[accountUid], accountUid, owner?.postReadMark, owner)').length - 1, 2)
})
