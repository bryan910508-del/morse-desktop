import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as entry from '../../src/renderer/src/channels/inquiry-entry'
import type { InquiryMessageItem } from '../../src/shared/channel-inquiries'

// Self-review 9 P1 (review 00:2x): a bar whose message left the window (deleted, expired, trimmed) was looked for again
// only after `from` — what came after the room's open — so the unread messages the room had at its open lost their bar for
// good. tdesktop's sublist counts the bar again from its inbox read position whenever it has none (ChatWidget::
// listMessagesBar, history_view_chat_section.cpp:5224-5315): the first message from the other side after the read position
// (the room document's readTill). Read at its end in front, it gets none, as before. When the window itself moved (↓ to the
// live page, a result read around — whether it reaches the newest changed), what came after the open is what counts, as
// self-review 9 F1 settled.
const base = 1_750_000_000_000
const item = (id: string, at: number, own = false) => ({ id, own, system: false, createdAt: base + at }) as unknown as InquiryMessageItem
const read = (id: string, at: number) => ({ at: base + at, id })
type Bar = { id: string | null; from: { at: number; id: string } | null }
type Start = (id: string | null, items: readonly InquiryMessageItem[], opened?: { at: number; id: string } | null) => Bar
type Step = (bar: Bar, items: readonly InquiryMessageItem[], readTill: { at: number; id: string } | null, reading: boolean, reachesEnd?: boolean) => Bar
const api = entry as unknown as { inquiryBarAtEntry: Start; inquiryBarAfterOpen: Step }
const opened = [item('a1', 1), item('a2', 2), item('mine', 3, true), item('u1', 4), item('u2', 5), item('u3', 6)]

test('P1: opened with three unread, the bar\'s message deleted — the bar goes to the first unread left', () => {
  let bar = api.inquiryBarAfterOpen(api.inquiryBarAtEntry('u1', opened), opened, read('a2', 2), false, true)
  assert.equal(bar.id, 'u1')
  bar = api.inquiryBarAfterOpen(bar, opened.filter(row => row.id !== 'u1'), read('a2', 2), false, true)
  assert.equal(bar.id, 'u2')
})

test('P1: everything read, then the bar\'s message deleted — no bar', () => {
  let bar = api.inquiryBarAfterOpen(api.inquiryBarAtEntry('u1', opened), opened, read('a2', 2), false, true)
  bar = api.inquiryBarAfterOpen(bar, opened.filter(row => row.id !== 'u1'), read('u3', 6), false, true)
  assert.equal(bar.id, null)
})

test('P1: the bar\'s message deleted while the room is read at its end — no bar, and what comes after is new', () => {
  let bar = api.inquiryBarAfterOpen(api.inquiryBarAtEntry('u1', opened), opened, read('a2', 2), false, true)
  const left = opened.filter(row => row.id !== 'u1')
  bar = api.inquiryBarAfterOpen(bar, left, read('a2', 2), true, true)
  assert.equal(bar.id, null)
  // Not read again: the room was read at its end, so only what comes after that is new (unchanged).
  bar = api.inquiryBarAfterOpen(bar, left, read('a2', 2), false, true)
  assert.equal(bar.id, null)
  bar = api.inquiryBarAfterOpen(bar, [...left, item('n1', 7)], read('a2', 2), false, true)
  assert.equal(bar.id, 'n1')
})

test('P1: the bar\'s message trimmed off a window joined to the live page — the first unread left', () => {
  let bar = api.inquiryBarAfterOpen(api.inquiryBarAtEntry('u1', opened), opened, read('a2', 2), false, true)
  bar = api.inquiryBarAfterOpen(bar, [item('u2', 5), item('u3', 6), item('n1', 7)], read('a2', 2), false, true)
  assert.equal(bar.id, 'u2')
})

test('P1: a window that moved keeps self-review 9 F1 — ↓ from the window around the first unread puts no bar on the live page', () => {
  const around = [item('a2', 2), item('u1', 4), item('u2', 5)], live = [item('u3', 6), item('v1', 8), item('v2', 9)]
  let bar = api.inquiryBarAfterOpen(api.inquiryBarAtEntry('u1', around, read('v2', 9)), around, read('a2', 2), false, false)
  assert.equal(bar.id, 'u1')
  bar = api.inquiryBarAfterOpen(bar, live, read('a2', 2), false, true)
  assert.equal(bar.id, null)
})

test('P1: the panel says whether its window reaches the newest', () => {
  const panel = readFileSync('src/renderer/src/channels/channel-inquiry-panel.tsx', 'utf8')
  assert.match(panel, /bar\.current = inquiryBarAfterOpen\(bar\.current, items, thread\.readTill, reading, !thread\.newerAvailable\)/)
})
