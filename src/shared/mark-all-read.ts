// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 42f8a36d4),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.

// gaps-3 #8: «모두 읽음으로 표시» of a chat list — the archive, a folder, all chats — as tdesktop's
// MarkAsReadMenu::AddChatListAction (menu/menu_mark_as_read.cpp:199-232): offered only while the list has a count or a mark,
// asking first past kMaxUnreadWithoutConfirmation (:35), and reading every chat of it, muted ones included
// (MarkAsReadChatList :116-128 with MarkAsReadMuted::Include). A secret chat's reads are not this window's to send.
export const markAllReadConfirmOver = 1000
export interface ReadItem { id: string; unread: number; marked: boolean; secret?: boolean }
export function markAllReadPlan(items: readonly ReadItem[]): { ids: string[]; messages: number; confirm: boolean } {
  const chosen = items.filter(item => !item.secret && (item.unread > 0 || item.marked))
  const messages = chosen.reduce((sum, item) => sum + Math.max(0, item.unread), 0)
  return { ids: chosen.map(item => item.id), messages, confirm: messages > markAllReadConfirmOver }
}
