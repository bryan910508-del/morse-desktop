import { tr } from '../../../shared/i18n'

// P2 gaps-8 (reports/desktop/2026-12-05-p2-gaps-8.md) @42f8a36d4.
// ★2 Dialogs::Widget::updateScrollUpVisibility (dialogs_widget.cpp:1618-1626): «맨 위로» once the list has gone past half of
// historyToDownShownAfter (480 px, chat_helpers.style:1213), and not at the very bottom.
export function scrollUpShown(top: number, max: number): boolean { return top > 240 && top < max }

// ★5 CornerBadgeTTL (dialogs_row.cpp:176-206) writes the chat's auto-delete period in Ui::FormatTTLTiny's steps
// (ui/text/format_values.cpp:665-677): hours up to nine, days up to six, weeks up to three, months up to eleven, then a year.
export type TinyUnit = 'hours' | 'days' | 'weeks' | 'months' | 'years'
export function autoDeleteTiny(seconds: number): { unit: TinyUnit; count: number } | null {
  if (!(seconds > 0)) return null
  const day = 86400
  if (seconds <= 3600 * 9) return { unit: 'hours', count: Math.max(1, Math.floor(seconds / 3600)) }
  if (seconds <= day * 6) return { unit: 'days', count: Math.floor(seconds / day) }
  if (seconds <= day * 7 * 3) return { unit: 'weeks', count: Math.floor(seconds / (day * 7)) }
  if (seconds <= day * 31 * 11) return { unit: 'months', count: Math.floor(seconds / (day * 31)) }
  if (seconds <= day * 366) return { unit: 'years', count: Math.round(seconds / (day * 365)) }
  return null
}
const tinyKeys: Record<TinyUnit, string> = { hours: '{0}시간', days: '{0}일', weeks: '{0}주', months: '{0}개월', years: '{0}년' }
export function autoDeleteTinyText(seconds: number | undefined): string | null {
  const tiny = autoDeleteTiny(seconds ?? 0)
  return tiny ? tr(tinyKeys[tiny.unit], [tiny.count], 'tiny') : null
}

// #9 (chat_filters_tabs_strip.cpp:232-251): a folder tab's count is in the accent colour, grey only when every unread chat in
// it is muted (isMuted = includeMuted && count == muted) — not by which tab is chosen.
export function tabCountMuted(count: number, mutedCount: number): boolean { return count > 0 && count === mutedCount }
// #14 (Dialogs::Widget, dialogs_widget.cpp:1694-1703 · Window::OtherAccountsUnreadState): the ☰ button shows that another
// account on this device has unread messages, grey when all of them are muted.
export function otherAccountsUnread(states: readonly { active: boolean; unread: number; unreadMuted?: boolean }[]): 'none' | 'unread' | 'muted' {
  const others = states.filter(state => !state.active && state.unread > 0)
  if (!others.length) return 'none'
  return others.every(state => state.unreadMuted) ? 'muted' : 'unread'
}

// #4 (Dialogs::Widget, dialogs_widget.cpp:481-496 · jumpToTop(true) :2689-2716): a message sent from this device in a chat that
// is not pinned brings the list up to just below the pinned rows — not when the list is already above that point.
export function belowPinnedTop(scrollTop: number, viewHeight: number, rowHeight: number, pinnedRows: number): number | null {
  const target = Math.max(0, (rowHeight * (pinnedRows * 2 + 1) - viewHeight) / 2)
  return scrollTop <= target ? null : target
}
// A new item in a chat's outgoing queue (main's outgoing-changed) is a message sent here; the queue as first seen is not.
export function sentNow(before: ReadonlySet<string> | undefined, ids: readonly string[]): boolean {
  return before !== undefined && ids.some(id => !before.has(id))
}
