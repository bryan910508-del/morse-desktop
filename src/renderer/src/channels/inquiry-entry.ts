import type { InquiryMessageItem } from '../../../shared/channel-inquiries'
import { positionAt } from '../../../shared/model'
import { compareReadCursor, readCovers, readCursor, type ReadCursor } from '../../../shared/read-receipts'

// Review 16:1x (three apps alike — iOS didScrollToFirstInquiryUnreadOnOpen, Android renderInquiryEntryUnread): an inquiry
// room with unread messages opens at the first of them, under «읽지 않은 메시지», as tdesktop's channel direct-message
// sublist opens at its unread position (history_view_chat_section.cpp:255-290 ChatMemento::setFromHistory →
// setAroundPosition(UnreadMessagePosition); history_view_list_widget.cpp:1033-1037 stands at the unread bar) and puts the
// bar at the first message after the sublist's own inbox read till (listMessagesBar :5224-5268). The first unread is the
// first message from the other side after this account's read position in the room (lastReadAt · lastReadMessageId).
// Reading stays what the window shows (B618).
// Self-review 6 F4 (review 08:3x): with no read position (a room never read here, or one an older client wrote only the
// count for) there is no bar and the room opens at its end — tdesktop hides the bar when the read till is below 2
// (history_view_chat_section.cpp:5253-5254 `hidden = ... sublistTill < 2`) and then stands at the end
// (history_view_list_widget.cpp:1033-1037). And the bar is never higher than the server's count allows: of the first unread
// after the read position and the message `unread` messages from the other side up from the end, the lower one — a read
// position left behind (not moved by a read elsewhere) does not put the bar above messages the count says are read.
// Review 18:1x (마) replaces F4's first half: a room with no read position of this account's own that counts unread
// messages has read none of them — it opens at the other side's first message under the bar (bounded by the count as
// above), as a chat with no read position opens (B602) and as iOS and Android open a room.
// Plan 2026-11-15-inquiry-older-pages S2: the count says how far up from the room's end, so it bounds the bar only in a
// window that reaches the end; one read around the first unread (tdesktop loadAround) puts the bar after the read position.
export function inquiryFirstUnread(items: readonly InquiryMessageItem[], readTill: ReadCursor | null, unread: number, reachesEnd = true): string | null {
  if (unread <= 0) return null
  const others = items.flatMap((item, index) => !item.own && !item.system && item.createdAt !== null ? [{ item, index }] : [])
  const afterRead = others.find(({ item }) => !readTill || !readCovers(readTill, readCursor(positionAt(item.createdAt!, item.id))))
  if (!afterRead) return null
  if (!reachesEnd) return afterRead.item.id
  const byCount = others[Math.max(0, others.length - unread)]!
  return items[Math.max(afterRead.index, byCount.index)]!.id
}

// Review 22:4x (reports/desktop/2026-11-15-inquiry-bar-while-away.md §2): after the room is open, the bar is looked at again
// whenever it has none, as tdesktop's sublist does on every refresh (history_view_list_widget.cpp:933-934 ·
// checkUnreadBarCreation :1365-1381). While the room is not being read — the window not in front or under a layer
// (MainWindow::markingAsRead, mainwindow.cpp:597-607), or the list not at its end (scrolledTillEnd :828-830) — the first
// message from the other side after the read position goes under the bar (ChatWidget::listMessagesBar,
// history_view_chat_section.cpp:5270-5311); while it is read there, what comes is read and gets none. Once there the bar
// stays, read or not (a sublist never clears it on reading, :5206-5210), until its message leaves the window (refreshViewer
// :855-918). `from` is the newest message the room had when it opened or last showed while read: only what came after it
// is new — the messages there when it opened are the entry's (inquiryFirstUnread), never this rule's. No read position, no
// bar (Self-review 6 F4, :5253-5254).
export interface InquiryBar { id: string | null; from: ReadCursor | null; end?: boolean }
// Self-review 9 F1: also the room's newest when it first showed — the live page, before an entry read around its first
// unread (the place after which a message is new).
export function inquiryNewestPlace(items: readonly InquiryMessageItem[]): ReadCursor | null {
  for (let index = items.length - 1; index >= 0; index--) {
    const item = items[index]!
    if (item.createdAt !== null) return readCursor(positionAt(item.createdAt, item.id))
  }
  return null
}
function later(a: ReadCursor | null, b: ReadCursor | null): ReadCursor | null {
  return !a ? b : !b ? a : compareReadCursor(a, b) >= 0 ? a : b
}
export function inquiryBarAtEntry(id: string | null, items: readonly InquiryMessageItem[], opened: ReadCursor | null = null): InquiryBar {
  return { id, from: later(opened, inquiryNewestPlace(items)) }
}
// Self-review 9 P1 (review 00:2x): a bar whose message left a window that stayed (deleted, expired, trimmed) is counted
// again from the read position, as listMessagesBar counts it from the inbox read till (history_view_chat_section.cpp:
// 5224-5315) — the unread the room had at its open keep a bar. A window that moved (`end`, whether it reaches the newest,
// changed: ↓ to the live page, a result read around) keeps F1: only what came after the open counts.
export function inquiryBarAfterOpen(bar: InquiryBar, items: readonly InquiryMessageItem[], readTill: ReadCursor | null, reading: boolean, reachesEnd = true): InquiryBar {
  const kept = bar.id !== null && items.some(item => item.id === bar.id) ? bar.id : null
  if (reading) return { id: kept, from: later(bar.from, inquiryNewestPlace(items)), end: reachesEnd }
  if (kept !== null || !readTill) return { id: kept, from: bar.from, end: reachesEnd }
  const recount = bar.id !== null && bar.end === reachesEnd
  const first = items.find(item => {
    if (item.own || item.system || item.createdAt === null) return false
    const place = readCursor(positionAt(item.createdAt, item.id))
    return (recount || !bar.from || compareReadCursor(place, bar.from) > 0) && !readCovers(readTill, place)
  })
  return { id: first?.id ?? null, from: bar.from, end: reachesEnd }
}
