// iOS self-review C2 pair (review 11:0x): the note a notice leaves for its chat — «open at this message» — belongs to one
// account's open of one chat. It was kept by chat id alone and outlived that open: a notice whose chat did not open (not
// in the list yet, another account) left it behind, and a later open of the same chat id — by this account or, for a
// group both accounts are in, by the other — went to that old message instead of its first unread. tdesktop has no such
// note: the notice opens the chat at the message in one call of its own account's window (Window::SessionController::
// showPeerHistory with the message id), and nothing passes to a later open. Now the note names its account, and it goes
// as soon as the window shows anything but that chat.
export interface EntryNote { accountUid: string; chatId: string; messageId: string }

// The note for this account's open of this chat, if it is one.
export function entryNoteFor(note: EntryNote | null, accountUid: string, chatId: string): boolean {
  return Boolean(note && note.accountUid === accountUid && note.chatId === chatId)
}

// What the window still keeps after it changed: the note while its chat is the one shown, nothing otherwise.
export function entryNoteKept(note: EntryNote | null, view: { section: string; chatId: string | null; inquiry: unknown }): EntryNote | null {
  return note && view.section === 'chats' && view.chatId === note.chatId && view.inquiry === null ? note : null
}
