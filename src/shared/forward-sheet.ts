import { chatTarget, forwardComment, forwardSource, maxDeferredForwardTargets, type ForwardSource } from './forward'
import { maxForwardMessages } from './forward-batch'
import { deferredWhen, type DeferredKind } from './deferred-send'
import { sendWhenOnlineOffered, type PeerPresence } from './presence'
import { identifier, object } from './validation'
import { tr } from './i18n'

// Contract F-forward «다름 6» (contracts/F-forward-scheduled-draft.md, review 11-20 09:1x): the share box's send menu, as
// tdesktop's ShareBox::sendMenuDetails builds it (share_box.cpp:529-547 @42f8a36d4) — Saved Messages alone is Type::Reminder
// (the reminder only), another choice Type::Scheduled (silent and scheduled), and «when online» is added for a person whose
// last seen is shown (CanScheduleUntilOnline, history_view_schedule_box.cpp:299-308) — every peer chosen, several too
// (ranges::all_of, review 09:5x ①).

// tdesktop LastseenStatus::isHidden() is !_available (data_lastseen_status.h:39-53): «recently», within a week or a month and
// long ago are hidden; online and an exact moment are shown.
export function lastSeenShown(presence: PeerPresence | null | undefined): boolean {
  return presence?.s === 'online' || (presence?.s === 'present' && Boolean(presence.t))
}

// Review 11-23 13:4x (post-launch-list «온라인시 보내기 대상 규칙 세 앱 맞춤»; release review 1231 F2): who «온라인시 보내기»
// goes to, one rule for the composer's text, the field's forward and the share box — in the window (whether the row is
// offered) and in main (checked again before the write). tdesktop CanScheduleUntilOnline (history_view_schedule_box.cpp
// :299-307 @42f8a36d4): a user, not oneself, not a bot, not the notifications user, last seen not hidden. Morse has no bots;
// its official accounts are the notifications user. peerUid null: a 1:1 without exactly one other person; undefined: not
// given (the box's rows, whose peer is null then). peer: that person's last seen, null or undefined when not read yet.
// peerDeleted (review 11-24 08:5x ①, the same in the three apps): the 1:1's peer withdrew (DialogSummary.peerDeleted) — no
// person to wait for, whatever last seen the withdrawn account still carries.
export interface OnlineSendChat { chatId: string; kind: string; official?: boolean; peerDeleted?: boolean; peerUid?: string | null; peer?: PeerPresence | null }
export type OnlineSendRefusal = 'not-person' | 'hidden'
export function onlineSendRefusal(chat: OnlineSendChat, savedId: string): OnlineSendRefusal | null {
  if (chat.kind !== 'direct' || chat.official || chat.peerDeleted || chat.chatId === savedId || chat.peerUid === null) return 'not-person'
  return lastSeenShown(chat.peer) ? null : 'hidden'
}
// #142 (review 12-01 11:4x): where the window offers the row — the rule above, and as Telegram-iOS offers «Send When Online»
// only an exact last seen and not online now (presence.ts sendWhenOnlineOffered). Main keeps onlineSendRefusal alone, so an
// offer seen just before the person came online is still taken.
export function onlineSendOffered(chat: OnlineSendChat, savedId: string): boolean {
  return onlineSendRefusal(chat, savedId) === null && sendWhenOnlineOffered(chat.peer)
}
export const onlineSendRefusalText = (refusal: OnlineSendRefusal): string =>
  refusal === 'not-person' ? tr('온라인 시 보내기는 1:1 채팅에서만 할 수 있어요') : tr('보내는 방식을 다시 선택해 주세요.')

export interface ForwardSheetChoice {
  // official: a 1:1 with an official account — tdesktop's isNotificationsUser and bots never take «when online».
  chats: { chatId: string; kind: 'direct' | 'group'; peer?: PeerPresence | null; official?: boolean }[]
  // Inquiry rooms chosen: sent to at once (sendMorseInquiryMessage), never queued or silent.
  rooms: number
  savedId: string
  // A box opened in an inquiry room: its messages are not in chats/, so they cannot be read again for the queue.
  fromInquiry: boolean
  // forward_media_share: the queue takes copies only through the share (contract «다름 5» ③).
  scheduleOn: boolean
}
export interface ForwardSheetRows { silent: boolean; schedule: 'scheduled' | 'reminder' | null; online: boolean }
export function forwardSheetRows(choice: ForwardSheetChoice): ForwardSheetRows {
  const { chats, rooms, savedId } = choice
  const savedOnly = chats.length === 1 && !rooms && chats[0]!.chatId === savedId
  const direct = !rooms && !choice.fromInquiry && chats.length > 0
  // #53 ⑤: a scheduled or «온라인시 보내기» forward takes twenty chats (forward.ts maxDeferredForwardTargets); more, and the
  // box offers sending now alone.
  const later = direct && choice.scheduleOn && chats.length <= maxDeferredForwardTargets
  return {
    silent: direct && !savedOnly,
    schedule: later ? savedOnly ? 'reminder' : 'scheduled' : null,
    online: later && chats.every(chat => onlineSendOffered(chat, savedId))
  }
}

// Contract Y1 (review 11-20 15:5x): a 1:1 with a person this account blocked is refused before anything is written, for
// every way the box sends. tdesktop's ShareBox leaves it to the server, which takes it; Morse's server refuses it after the
// write (morse-release-authority.js :244-248, the socket's BLOCKED), so it would fail late on its row or at its time. iOS
// refuses it from its blocked list too (AppState.isBlocked → chat.t043). A list not read yet refuses nothing — the server's
// answer stays, as before; a person who blocked this account is the server's alone.
export function blockedChoice(chats: { chatId: string; kind: 'direct' | 'group'; peerUid?: string | null }[], savedId: string, blocked: readonly string[] | null): boolean {
  return Boolean(blocked?.length) && chats.some(chat => chat.kind === 'direct' && chat.chatId !== savedId && Boolean(chat.peerUid) && blocked!.includes(chat.peerUid!))
}

// What the box queues: the messages it was opened with (one chat's), or a field's draft («받는 이 바꾸기»).
export type ForwardSheetItems = { sources: ForwardSource[] } | { draftChatId: string }
export interface ForwardSheetScheduleRequest { id: string; kind: DeferredKind; scheduledAt: number | null; silent: boolean; targets: string[]; items: ForwardSheetItems; comment?: string }
export function forwardSheetScheduleRequest(raw: unknown): ForwardSheetScheduleRequest {
  const value = object(raw), when = deferredWhen(value)
  if (!Array.isArray(value.targets) || !value.targets.length || value.targets.length > maxDeferredForwardTargets) throw new Error(tr('전달할 대화를 {0}개 이내로 선택해 주세요.', [maxDeferredForwardTargets]))
  const targets = value.targets.map(identifier)
  if (new Set(targets).size !== targets.length || !targets.every(chatTarget)) throw new Error(tr('전달할 다른 대화를 확인해 주세요.'))
  const items = object(value.items)
  let parsed: ForwardSheetItems
  if (items.draftChatId !== undefined) parsed = { draftChatId: identifier(items.draftChatId) }
  else {
    if (!Array.isArray(items.sources) || !items.sources.length || items.sources.length > maxForwardMessages) throw new Error(tr('메시지는 {0}개, 전달 대상은 {1}개까지 선택해 주세요.', [maxForwardMessages, maxDeferredForwardTargets]))
    const sources = items.sources.map(forwardSource)
    if (new Set(sources.map(source => source.messageId)).size !== sources.length || sources.some(source => source.chatId !== sources[0]!.chatId) || !chatTarget(sources[0]!.chatId)) throw new Error(tr('같은 대화의 서로 다른 메시지를 선택해 주세요.'))
    parsed = { sources }
  }
  return { id: identifier(value.id), ...when, targets, items: parsed, ...forwardComment(value.comment) }
}
