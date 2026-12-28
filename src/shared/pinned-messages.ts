import type { MessagePosition } from './model'
import { identifier, object } from './validation'
import { tr } from './i18n'

// MorseMessenger iOS ChatRoomView bookmarkLimit: pinned messages per chat, both kinds together.
export const freePinLimit = 3
export const premiumPinLimit = 10

// One pinned message of the open chat: "나에게만 고정" is kept on this device (iOS isBookmarked),
// "모두에게 고정" is chats/{id}.pinnedForAllMessageIds shared with everyone in the chat.
export interface PinnedMessageItem {
  id: string
  forMe: boolean
  forAll: boolean
  status: 'loading' | 'ready' | 'unavailable'
  preview: string
  position: MessagePosition | null
  // Decide-86b F2: the message's forum topic, once read (none — the general one).
  categoryId?: string
}
export interface PinnedMessagesSnapshot { chatId: string; items: PinnedMessageItem[]; limit: number }
// B543: the open chat's pinned messages that can be shown — both kinds, in their order — for the pinned bar, the menu's
// «고정 해제» and the pin on the bubble (tdesktop BottomInfo Flag::Pinned, history_view_bottom_info.cpp:677-678).
export function shownPins(pinned: PinnedMessagesSnapshot | null, chatId: string): PinnedMessageItem[] {
  return pinned?.chatId === chatId ? pinned.items.filter(item => item.status !== 'unavailable') : []
}
// #1186 (user 12-28): the bar and its list have those whose message is known. A pin may stand for a message that is gone — nothing takes it off the room when its
// message goes — and until the server has said so an empty bar would come, and go again, at every opening of the room.
export function readyPins(pinned: PinnedMessagesSnapshot | null, chatId: string): PinnedMessageItem[] {
  return shownPins(pinned, chatId).filter(item => item.status === 'ready')
}
export function pinnedMessageIds(pinned: PinnedMessagesSnapshot | null, chatId: string): Set<string> {
  return new Set(shownPins(pinned, chatId).map(item => item.id))
}
export interface PinMessageRequest { chatId: string; messageId: string; scope: 'me' | 'all'; pin: boolean }

export function pinMessageRequest(raw: unknown): PinMessageRequest {
  const value = object(raw)
  if ((value.scope !== 'me' && value.scope !== 'all') || typeof value.pin !== 'boolean') throw new Error(tr('고정 방식을 다시 선택해 주세요.'))
  return { chatId: identifier(value.chatId), messageId: identifier(value.messageId), scope: value.scope, pin: value.pin }
}
