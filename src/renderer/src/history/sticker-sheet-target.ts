import { createContext } from 'react'

// Review 12:5x: where a sticker set sheet sends — the place it was opened from, as tdesktop's StickerSetBox sends into the
// peer of the controller it was shown for (a chat, or a 1:1 inquiry room through the room's own send). Not the main
// process's selected chat: an inquiry room is not one, and the chat on screen may change while the sheet is up.
export type StickerSheetTarget = { kind: 'chat'; chatId: string } | { kind: 'inquiry'; requestId: string; inquiryId: string }

// The place a message's sticker bubble opens its set for. A chat's bubble needs none (its chatId is the place); an
// inquiry room provides itself, as its bubbles are drawn with the room's id.
export const StickerSheetPlace = createContext<StickerSheetTarget | null>(null)

// Whether the sheet may still send: its place is the one on screen, in the account it was opened in. Otherwise it sends
// nowhere (the room was left, another opened, the account changed).
export function stickerSheetOpen(target: StickerSheetTarget | null, accountUid: string,
  here: { chatId: string | null; inquiryThread: string | null; activeAccountUid: string | null }): boolean {
  if (!target || here.activeAccountUid !== accountUid) return false
  return target.kind === 'chat' ? here.chatId === target.chatId : here.chatId === null && here.inquiryThread === target.inquiryId
}

type SheetSends = {
  sendPackSticker(accountUid: string, chatId: string, id: string, setId: string, itemId: string, reply: null, silent?: boolean): Promise<unknown>
  sendInquiryPackSticker(accountUid: string, request: { requestId: string; inquiryId: string; messageId: string; silent?: true }, setId: string, itemId: string): Promise<unknown>
}
// A sticker of the set into the sheet's place, «무음 전송» included: a chat's send, or the room's (inquiryStickerRequest).
export function stickerSheetSend(morse: SheetSends, accountUid: string, target: StickerSheetTarget, setId: string, itemId: string, silent: boolean): Promise<unknown> {
  return target.kind === 'chat'
    ? morse.sendPackSticker(accountUid, target.chatId, crypto.randomUUID(), setId, itemId, null, silent)
    : morse.sendInquiryPackSticker(accountUid, { requestId: target.requestId, inquiryId: target.inquiryId, messageId: crypto.randomUUID().toUpperCase(), ...(silent ? { silent: true as const } : {}) }, setId, itemId)
}
