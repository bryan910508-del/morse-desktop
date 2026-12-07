import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as entry from '../../src/renderer/src/channels/inquiry-entry'
import type { InquiryMessageItem } from '../../src/shared/channel-inquiries'

// Review 22:4x (reports/desktop/2026-11-15-inquiry-bar-while-away.md §2): an inquiry room placed its «읽지 않은 메시지» bar
// once, on the first page of an open (channel-inquiry-panel.tsx:170). A room open while the window was behind got its new
// messages with no bar, and they went read without one when the window came back. tdesktop's sublist (ChatWidget) looks
// again on every refresh while it has no bar (history_view_list_widget.cpp:933-934 · :1365-1381) and puts one at the first
// message from the other side after its read position whenever the list is not being read — the window not in front
// (MainWindow::markingAsRead, mainwindow.cpp:597-607) or the list not at its end (scrolledTillEnd :828-830) —
// (history_view_chat_section.cpp:5253 · :5270-5311); once there, the bar stays until its message leaves the list
// (:855-918). The room does the same now; what this window read while at its end is not put under a bar.
const base = 1_750_000_000_000
const item = (id: string, at: number, own = false, system = false) => ({ id, own, system, createdAt: base + at }) as unknown as InquiryMessageItem
type Bar = { id: string | null; from: { at: number; id: string } | null }
type Step = (bar: Bar, items: readonly InquiryMessageItem[], readTill: { at: number; id: string } | null, reading: boolean) => Bar
type Start = (id: string | null, items: readonly InquiryMessageItem[]) => Bar
const read = (id: string, at: number) => ({ at: base + at, id })
function rule(): { start: Start; step: Step } {
  const api = entry as unknown as { inquiryBarAtEntry?: Start; inquiryBarAfterOpen?: Step }
  assert.equal(typeof api.inquiryBarAtEntry, 'function', 'the bar begins where the room opened')
  assert.equal(typeof api.inquiryBarAfterOpen, 'function', 'one rule for a bar after the room is open')
  return { start: api.inquiryBarAtEntry!, step: api.inquiryBarAfterOpen! }
}
const opened = [item('a1', 1), item('mine', 2, true), item('a2', 3)]

test('① opened with nothing unread, three messages that come while the window is behind are under a bar at the first', () => {
  const { start, step } = rule()
  let bar = start(null, opened)
  bar = step(bar, opened, read('a2', 3), false)
  assert.equal(bar.id, null, 'nothing new: no bar')
  const later = [...opened, item('b1', 4), item('b2', 5), item('b3', 6)]
  bar = step(bar, later, read('a2', 3), false)
  assert.equal(bar.id, 'b1')
})

test('② a message that comes while the room is read at its end in front is not under a bar', () => {
  const { start, step } = rule()
  let bar = start(null, opened)
  const later = [...opened, item('b1', 4)]
  bar = step(bar, later, read('a2', 3), true)
  assert.equal(bar.id, null)
  // The room's read position comes later than the message (the room document is followed): read here, it never gets a bar.
  bar = step(bar, [...later, item('b2', 5)], read('a2', 3), false)
  assert.equal(bar.id, 'b2', 'what came after the window stopped reading')
})

test('③ a message that comes while the room is read further up, in front, is under a bar', () => {
  const { start, step } = rule()
  // Not reading: the window in front but not at its end.
  const bar = step(start(null, opened), [...opened, item('b1', 4)], read('a2', 3), false)
  assert.equal(bar.id, 'b1')
})

test('④ a bar once placed stays where it is as more messages come and as the room is read', () => {
  const { start, step } = rule()
  let bar = step(start(null, opened), [...opened, item('b1', 4)], read('a2', 3), false)
  bar = step(bar, [...opened, item('b1', 4), item('b2', 5)], read('a2', 3), false)
  assert.equal(bar.id, 'b1')
  bar = step(bar, [...opened, item('b1', 4), item('b2', 5)], read('b2', 5), true)
  assert.equal(bar.id, 'b1', 'read, the bar stays (tdesktop clears it on reading only for a plain chat)')
  // The bar the room opened with stays the same way.
  assert.equal(step(start('a1', opened), [...opened, item('b1', 4)], read('a2', 3), false).id, 'a1')
})

test('⑤ a bar whose message leaves the window goes, and the next message that comes is under a new one', () => {
  const { start, step } = rule()
  let bar = step(start(null, opened), [...opened, item('b1', 4)], read('a2', 3), false)
  assert.equal(bar.id, 'b1')
  bar = step(bar, opened, read('a2', 3), true)
  assert.equal(bar.id, null, 'its message was deleted')
  bar = step(bar, [...opened, item('b2', 5)], read('a2', 3), false)
  assert.equal(bar.id, 'b2')
})

test('no bar without a read position, nor at this side\'s own or a notice, nor above what was there when the room opened', () => {
  const { start, step } = rule()
  // Self-review 6 F4: tdesktop hides the bar when the read till is below 2.
  assert.equal(step(start(null, opened), [...opened, item('b1', 4)], null, false).id, null)
  assert.equal(step(start(null, opened), [...opened, item('own', 4, true), item('sys', 5, false, true)], read('a2', 3), false).id, null)
  // Opened at its end with its first unread not read (entryEnd): the messages that were there are not new.
  assert.equal(step(start(null, opened), opened, read('x', 0), false).id, null)
})
