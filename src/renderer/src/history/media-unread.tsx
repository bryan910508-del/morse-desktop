// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 42f8a36d4),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import type { ChatMessage, DesktopSnapshot } from '../../../shared/model'
import { mediaUnread } from '../../../shared/voice-listened'
import { tr } from '../../../shared/i18n'
import { desktop, dialogById, useDesktop } from '../app/store'

// #179: the dot after a voice or round video message's length until it is played (tdesktop history_view_document.cpp
// :1072-1083 · history_view_gif.cpp:955-968 — 7 px, 5 px after the length, ui/chat/chat.style:157-159).
export function unreadIn(snapshot: DesktopSnapshot | null | undefined, accountUid: string, chatId: string, message: ChatMessage): boolean {
  if (!snapshot || snapshot.activeAccountUid !== accountUid) return false
  return mediaUnread(message, accountUid, dialogById(snapshot, chatId), snapshot.voiceListened)
}
export function useMediaUnread(accountUid: string, chatId: string, message: ChatMessage): boolean {
  return useDesktop(snapshot => unreadIn(snapshot, accountUid, chatId, message))
}
export function MediaUnreadDot() {
  return <span className="media-unread" role="img" aria-label={tr('아직 재생하지 않음')} />
}
// Played (playback-bar.tsx startPlayback): a received message that still has its dot is told once (tdesktop
// media_player_instance.cpp:924-926 → data_session.cpp:2049-2060 markMediaRead — only isIncomingUnreadMedia).
export function listenedNow(accountUid: string, chatId: string, messageId: string, messages: readonly ChatMessage[]): void {
  const message = messages.find(item => item.id === messageId)
  if (!message || message.senderId === accountUid || !unreadIn(desktop.value, accountUid, chatId, message)) return
  void window.morse.markContentRead(accountUid, chatId, messageId).catch(() => {})
}
