// Review 13:2x P2: «무음 전송» is not offered in Saved Messages, as in tdesktop — its send menu there is Type::Reminder
// (history_widget.cpp:6086-6094 `_peer->isSelf()`), and FillSendMenu adds «Send without sound» only for another type
// (menu/menu_send.cpp:747). Every silent line (the send button, the sticker panel and set sheet, the files box, the voice
// bars) asks this. A 1:1 inquiry room is never Saved Messages.
export function canSendSilently(accountUid: string, chatId: string): boolean {
  return !isSavedMessages(accountUid, chatId)
}
// This account's own memo chat — tdesktop's `_peer->isSelf()`, whose send menu is Type::Reminder (review 13:2x 덧: the
// schedule row and its box read «리마인더 설정» there, menu_send.cpp:755-757 · history_view_schedule_box.cpp:346-348).
export function isSavedMessages(accountUid: string, chatId: string): boolean {
  return chatId === `memo_${accountUid}`
}
