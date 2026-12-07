import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { EndFollower } from '../../src/renderer/src/history/keep-bottom'
import * as place from '../../src/renderer/src/channels/inquiry-place'
import { inquiryFirstUnread } from '../../src/renderer/src/channels/inquiry-entry'
import type { InquiryMessageItem } from '../../src/shared/channel-inquiries'

// Self-review 6 (reports/desktop/2026-11-14-self-review-6.md, review 08:3x).
// F2: the screen locking (main sends no rooms), a fast user switch or a failed messages watch replaces an inquiry room's
// rows with a spinner or a notice; the list's scroll clamps to 0 and its scroll event reached the end follower, which then
// counted the room as at its end — so when the rows came back it went there and read what it never showed. tdesktop keeps a
// history's scroll state (scroll top item and offset) and restores it; the chat keeps a held place (B184d).
// F4: see inquiry-entry.ts.
const box = (scrollHeight: number, scrollTop: number, clientHeight = 300) => ({ scrollHeight, scrollTop, clientHeight })

test('F2 (the path): a scroll seen on the emptied list makes the follower take the room to its end when rows return', () => {
  const follower = new EndFollower()
  const reading = box(5000, 1000)
  follower.scrolled(reading)
  follower.changed(reading, 0)
  assert.equal(reading.scrollTop, 1000, 'read far from the end: the room keeps its place')
  follower.scrolled(box(300, 0))
  const back = box(5000, 0)
  follower.changed(back, 0)
  assert.equal(back.scrollTop, 5000, 'after a scroll on the empty list the follower took the room to its end')
})

test('F2 (the fix): the room keeps where it was read, takes no scroll while its rows are away, and stands there again', () => {
  const on = (place as unknown as { placeOnTop?: (rows: { id: string; top: number; bottom: number }[], listTop: number) => { id: string; offset: number } | null }).placeOnTop
  const shift = (place as unknown as { placeShift?: (kept: { id: string; offset: number }, rowTop: number, listTop: number) => number }).placeShift
  assert.equal(typeof on, 'function'); assert.equal(typeof shift, 'function')
  const kept = on!([{ id: 'a1', top: 0, bottom: 90 }, { id: 'a2', top: 90, bottom: 200 }, { id: 'a3', top: 200, bottom: 300 }], 120)
  assert.deepEqual(kept, { id: 'a2', offset: 30 }, 'the top row on screen and how far into it')
  assert.equal(shift!(kept!, 450, 120), 360, 'scrolled so a2 stands 30 px above the list top again')
  const panel = readFileSync('src/renderer/src/channels/channel-inquiry-panel.tsx', 'utf8')
  assert.match(panel, /if \(!element \|\| !rowsShownNow\.current\) return\n    const distance = follower\.scrolled\(element\)/, 'no scroll is the reader\'s while the rows are away')
  assert.match(panel, /onScroll=\{onListScroll\}/)
  const restore = panel.indexOf('element.scrollTop += placeShift(place, row.getBoundingClientRect().top, element.getBoundingClientRect().top)')
  assert.ok(restore > 0 && restore < panel.indexOf('follower.changed(element, waiting.length)'), 'stood at again before the follower')
})

// Review 18:1x (마) replaces the first half: a room never read here that counts unread messages opens at its first unread
// under the bar, from its beginning, bounded by the count as a read position left behind is.
test('F4: no read position — the bar from the beginning (마); a read position left behind — the bar no higher than the count allows', () => {
  const base = 1_750_000_000_000
  const item = (id: string, at: number, own = false) => ({ id, own, system: false, createdAt: base + at }) as unknown as InquiryMessageItem
  const items = [item('a1', 1), item('a2', 2), item('mine', 3, true), item('a3', 4), item('a4', 5)]
  assert.equal(inquiryFirstUnread(items, null, 4), 'a1', 'never read here: the other side\'s first message (마)')
  assert.equal(inquiryFirstUnread(items, null, 2), 'a3', 'never read here, two unread: the count bounds it')
  assert.equal(inquiryFirstUnread(items, null, 0), null, 'nothing unread: the end, no bar')
  assert.equal(inquiryFirstUnread(items, { at: base + 1, id: 'a1' }, 3), 'a2', 'the read position and the count agree')
  assert.equal(inquiryFirstUnread(items, { at: base + 1, id: 'a1' }, 1), 'a4', 'the read position is behind the count: one unread, the last')
  assert.equal(inquiryFirstUnread(items, { at: base + 1, id: 'a1' }, 9), 'a2', 'more unread than kept: the read position decides')
})
