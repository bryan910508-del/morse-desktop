import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as entry from '../../src/renderer/src/channels/inquiry-entry'
import type { InquiryMessageItem } from '../../src/shared/channel-inquiries'

// Self-review 9 F1 (reports/desktop/2026-11-15-self-review-9.md): a room that opened around its first unread (entryWait →
// around, a window short of the newest) took the newest of that window as the place after which a message is new
// (inquiryBarAtEntry). ↓ to the live page then put «읽지 않은 메시지» over the oldest message of that page from the other
// side — one the room had when it opened, 300 rows up — and a search result newer than that window put it at the top of
// the window read around it. What came after the room's newest at its open is new; the room's newest is the live page
// main showed first, before it read around the first unread.
const base = 1_750_000_000_000
const item = (n: number, own = false) => ({ id: `m${String(n).padStart(4, '0')}`, own, system: false, createdAt: base + n }) as unknown as InquiryMessageItem
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, index) => item(from + index))
const place = (n: number) => ({ at: base + n, id: `m${String(n).padStart(4, '0')}` })
type Bar = { id: string | null; from: { at: number; id: string } | null }
type Start = (id: string | null, items: readonly InquiryMessageItem[], opened?: { at: number; id: string } | null) => Bar
type Step = (bar: Bar, items: readonly InquiryMessageItem[], readTill: { at: number; id: string } | null, reading: boolean) => Bar
type Newest = (items: readonly InquiryMessageItem[]) => { at: number; id: string } | null
const api = entry as unknown as { inquiryBarAtEntry: Start; inquiryBarAfterOpen: Step; inquiryNewestPlace?: Newest }

test('F1: a room opened around its first unread puts no bar on the live page it had when it opened', () => {
  assert.equal(typeof api.inquiryNewestPlace, 'function', 'the room\'s newest when it first showed')
  const live = range(701, 1000), around = range(341, 461)
  const opened = api.inquiryNewestPlace!(live)
  assert.deepEqual(opened, place(1000))
  let bar = api.inquiryBarAtEntry('m0401', around, opened)
  // ↓: the live page comes back, the follower not yet at its end — not read.
  bar = api.inquiryBarAfterOpen(bar, live, place(461), false)
  assert.equal(bar.id, null, 'm0701 was there when the room opened')
  // A message that comes after it is new.
  bar = api.inquiryBarAfterOpen(bar, [...range(702, 1000), item(1001)], place(461), false)
  assert.equal(bar.id, 'm1001')
})

test('F1: a search result newer than the window around the first unread is not put under a bar', () => {
  const opened = api.inquiryNewestPlace!(range(701, 1000))
  const bar = api.inquiryBarAfterOpen(api.inquiryBarAtEntry('m0401', range(341, 461), opened), range(840, 960), place(461), false)
  assert.equal(bar.id, null)
})

test('F1: the panel keeps the newest of the first ready page, before the entry waits for the page around its first unread', () => {
  const panel = readFileSync('src/renderer/src/channels/channel-inquiry-panel.tsx', 'utf8')
  assert.match(panel, /if \(openedAt\.current === undefined && ready && thread\) openedAt\.current = inquiryNewestPlace\(items\)/)
  assert.match(panel, /bar\.current = inquiryBarAtEntry\(entry\.current\.id, items, openedAt\.current \?\? null\)/)
})
