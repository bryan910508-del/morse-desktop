import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// Review 14:2x (reports/desktop/2026-11-14-inquiry-down-chip-table.md): the three apps show on an inquiry room's ↓ button
// this account's live unread count of the room — the room document's unreadForOwner or unreadForSubscriber, which the
// server counts again on every read, «delete for me» and clear — as tdesktop's channel direct-message sublist shows
// `_sublist->unreadCountValue()` (history_view_chat_section.cpp:4210-4213 → refreshUnreadCountBadge :3695-3698). Desktop drew
// the arrow alone; main already read the count (decodeInquiry → inquiry.unread) for the list but not for the room.
test('the open room carries its unread count from the room document, as it changes', () => {
  const main = readFileSync('src/main/accounts/channel-inquiries.ts', 'utf8')
  assert.match(main, /outboxRead: null, unread: 0[ ,]/, 'a room not read yet counts nothing')
  // Self-review 20 #1: an entry kept by a late (list-copy) start keeps the count it knew; any other read takes the room's.
  assert.match(main, /pinnedIds: this\.pinnedOf\(state, pinnedMessageIds\(doc\.fields\)\), outboxRead: inquiry\.outboxRead,\n[^\n]*\n[^\n]*\n\s+\.\.\.\(late && !decideLate \? \{\} : \{ unread: inquiry\.unread[ ,]/, 'the first read of the room document')
  assert.match(main, /outboxRead: current\.outboxRead, unread: current\.unread[ ,]/, 'every change of the room document')
  const shared = readFileSync('src/shared/channel-inquiries.ts', 'utf8')
  assert.match(shared, /  unread: number\n/)
})

test('the room\'s ↓ button shows it as a chat\'s does: in full (#927 C11), shown only away from the end', () => {
  const panel = readFileSync('src/renderer/src/channels/channel-inquiry-panel.tsx', 'utf8')
  assert.match(panel, /\{away && <button className="history-down" aria-label=\{withUnread\(tr\('최근 메시지로 이동'\), thread\?\.unread \?\? 0\)\}[^\n]*><ArrowDown size=\{22\} \/>\{\(thread\?\.unread \?\? 0\) > 0 && <span>\{unreadCounterText\(thread!\.unread\)\}<\/span>\}<\/button>\}/)
  const chat = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(chat, /<ArrowDown size=\{22\} \/>\{\(dialog\?\.unreadCount \?\? 0\) > 0 && <span>\{unreadCounterText\(dialog!\.unreadCount\)\}<\/span>\}/, 'the same form as the chat')
})
