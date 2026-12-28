import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as entry from '../../src/renderer/src/channels/inquiry-entry'
import type { InquiryMessageItem } from '../../src/shared/channel-inquiries'

// Review 16:1x (reports/desktop/2026-11-14-self-review-5.md §5): an inquiry room always opened at its end, so its first
// view said «at the end» and the newest was read — the unread above it, never shown, went read with it and the ↓ count
// went to 0 at once. iOS (didScrollToFirstInquiryUnreadOnOpen) and Android (renderInquiryEntryUnread) open at the first
// unread; tdesktop's channel direct-message sublist opens at its unread position under its bar
// (history_view_chat_section.cpp:255-290, history_view_list_widget.cpp:1033-1037, listMessagesBar :5224-5268). Now Desktop
// does too, and reads what it shows from there (B618).
const base = 1_750_000_000_000
const item = (id: string, at: number, own = false, system = false) => ({ id, own, system, createdAt: base + at }) as unknown as InquiryMessageItem
type First = (items: readonly InquiryMessageItem[], readTill: { at: number; id: string } | null, unread: number) => string | null

test('the first unread is the first message from the other side after this account\'s read position', () => {
  const first = (entry as unknown as { inquiryFirstUnread?: First }).inquiryFirstUnread
  assert.equal(typeof first, 'function', 'one rule for where the room opens')
  const items = [item('a1', 1), item('mine', 2, true), item('a2', 3), item('sys', 4, false, true), item('a3', 5)]
  assert.equal(first!(items, { at: base + 1, id: 'a1' }, 2), 'a2', 'after a1; this side\'s own message is not unread')
  // Review 18:1x (마) replaces self-review 6 F4 here: no read position, unread counted — nothing read yet, the other side's
  // first message under the bar (as a chat, B602, and iOS · Android).
  assert.equal(first!(items, null, 3), 'a1', 'nothing read yet: the other side\'s first message')
  assert.equal(first!(items, { at: base + 5, id: 'a3' }, 1), null, 'all read: the end')
  assert.equal(first!([item('a1', 1), item('a2', 2)], { at: base + 2, id: 'a2' }, 1), null)
})

test('the room carries this account\'s read position, opens once at the first unread under the bar, before the follower', () => {
  const main = readFileSync('src/main/accounts/channel-inquiries.ts', 'utf8')
  assert.match(main, /readTill: inquiryOutboxRead\(f, uid\) \}/)
  // Review 18:1x ③: a room opened from the list's copy also says it holds its reading for the network — review 14:1x: when
  // its entry is still being decided (decideLate). #479: started on the room's own kept copy it is 'waiting' (no network hint).
  assert.match(main, /\.\.\.\(late && !decideLate \? \{\} : \{ unread: inquiry\.unread, readTill: inquiry\.readTill \}\),\n(?:\s+\/\/[^\n]*\n)*\s+\.\.\.\(decideLate \? \{ entryEnd: true as const, entryHeld: fromCopy \? 'waiting' as const : 'network' as const \} : \{\}\) \}/)
  // Self-review 18 F3: the room's own answer also takes a refusal's notice away once nothing is unread.
  assert.match(main, /unread: current\.unread, readTill: current\.readTill,\n[^\n]*\n\s+\.\.\.\(state\.value\.entryHeld === 'failed' && current\.unread <= 0 \? \{ entryHeld: 'other' as const \} : \{\}\) \}/)
  const panel = readFileSync('src/renderer/src/channels/channel-inquiry-panel.tsx', 'utf8')
  // Self-review 6 F5: on the first ready page, even an empty one.
  assert.match(panel, /if \(entry\.current === null && shownReady && thread\) entry\.current = \{ id: !thread\.entryEnd && thread\.unread > 0 && items\.length \? inquiryFirstUnread\(items, thread\.readTill, thread\.unread, !thread\.newerAvailable\) : null, placed: false \}/, 'decided once, on the first page')
  const place = panel.indexOf('element.scrollTop += row.getBoundingClientRect().top - element.getBoundingClientRect().top')
  const follow = panel.indexOf('follower.changed(element, waiting.length)')
  assert.ok(place > 0 && follow > place, 'placed before the follower would take the room to its end')
  assert.match(panel, /setAway\(follower\.scrolled\(element\) > 480\)\n  \}, \[newest, unreadEntryId\]\)/, 'the follower knows the room is not at its end')
  // Review 22:4x: the bar drawn is the entry's, kept or followed by one over what comes while the room is not read
  // (inquiry-bar-arrival.test.ts).
  assert.match(panel, /bar\.current = inquiryBarAtEntry\(entry\.current\.id, items, openedAt\.current \?\? null\)/)
  assert.match(panel, /\{barId === item\.id && <div className="history-unread-bar">\{tr\('새 메시지', \[\], 'divider'\)\}<\/div>\}/)
})
