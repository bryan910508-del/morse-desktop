import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { ChatMessage } from '../../src/shared/model'
import { unreadEntry } from '../../src/shared/unread-entry'

// B610-D (reports/desktop/2026-11-12-android-findings-crosscheck.md ①, review 22:3x (가)): a message is written before the
// server bumps chats/{id}.unreadCounts, and the list and the history are two streams. Opened in between (a notice pressed
// at once), the history held the new message after the read position while the list still said 0, and «0» opened the
// room at the bottom — or at the place it was left — with no divider, decided once. tdesktop takes the first unread from
// the messages it holds and the read position (History::calculateFirstUnreadMessage, history.cpp:2131-2152), its count
// moving with them (newItemAdded :1724-1726). With a read position the count is no longer the gate.
const me = 'me', peer = 'peer', base = 1_750_000_000
const message = (index: number, from = peer): ChatMessage => ({ id: `m${index}`, senderId: from, readEligible: from !== me, system: false,
  position: { seconds: base + index, nanoseconds: 0, id: `m${index}` } } as ChatMessage)
const page = { messages: [message(1), message(2), message(3, me), message(4), message(5)], hasMore: true }
const cursor = { at: (base + 3) * 1000, id: 'm3' }

test('a count not caught up yet (0) with a newer message after the read position opens at that message', () => {
  assert.deepEqual(unreadEntry(page, 2, cursor, me), { kind: 'message', id: 'm4' }, 'with the count caught up')
  assert.deepEqual(unreadEntry(page, 0, cursor, me), { kind: 'message', id: 'm4' }, 'count not caught up yet')
})

test('nothing after the read position stays at the bottom whatever the count says', () => {
  const read = { at: (base + 5) * 1000, id: 'm5' }
  assert.deepEqual(unreadEntry(page, 0, read, me), { kind: 'bottom' })
  assert.deepEqual(unreadEntry(page, 3, read, me), { kind: 'bottom' })
  assert.deepEqual(unreadEntry({ messages: [], hasMore: false }, 2, read, me), { kind: 'bottom' })
})

test('a page that does not reach the read position reads around it when the count or the page says there is something', () => {
  const far = { messages: [message(10), message(11)], hasMore: true }, before = { at: (base + 1) * 1000, id: 'm1' }
  assert.deepEqual(unreadEntry(far, 0, before, me), { kind: 'around' }, 'the page holds someone else\'s messages after it')
  const mine = { messages: [message(10, me), message(11, me)], hasMore: true }
  assert.deepEqual(unreadEntry(mine, 0, before, me), { kind: 'bottom' }, 'only my own: nothing to read around for')
  assert.deepEqual(unreadEntry(mine, 4, before, me), { kind: 'around' }, 'the count says there is')
})

test('no read position still goes by the count (B602 · #4)', () => {
  assert.deepEqual(unreadEntry(page, 0, null, me), { kind: 'bottom' })
  assert.deepEqual(unreadEntry(page, 1, null, me), { kind: 'message', id: 'm5' })
})

test('the room decides once more on the first live page after a kept page opened it at the bottom (person not moved)', () => {
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(widget, /keptRecheck\.current = next\.kept === true && entry\.kind !== 'message'/)
  assert.match(widget, /if \(keptRecheck\.current && !next\.kept && next\.status === 'ready'\) \{/)
  const reader = readFileSync('src/main/accounts/history-reader.ts', 'utf8')
  assert.match(reader, /this\.value\.kept = true/)
  assert.match(reader, /this\.value\.kept = undefined/)
})
