// #477 (contracts/group-invite-link.md §10-1 · §10-8): what a group shows its new members of the messages from before they came — its owner's
// setting, as Telegram's «Chat history for new members». The server writes it (setMorseGroupNewMemberHistory) and draws each new member's line;
// this app reads chats/{c}.newMemberHistory, and anything but «joined» there is all of it.
import { tr } from './i18n'
import { identifier, object } from './validation'

export type NewMemberHistory = 'joined' | 'all'
export function newMemberHistoryOf(raw: unknown): NewMemberHistory { return raw === 'joined' ? 'joined' : 'all' }
export function newMemberHistoryName(value: NewMemberHistory | undefined): string { return value === 'joined' ? tr('숨김', [], 'history') : tr('보임') }

export interface NewMemberHistoryEdit { chatId: string; value: NewMemberHistory }
export function newMemberHistoryEdit(raw: unknown): NewMemberHistoryEdit {
  const value = object(raw)
  if (Object.keys(value).some(key => key !== 'chatId' && key !== 'value') || (value.value !== 'joined' && value.value !== 'all')) throw new Error(tr('지금은 바꿀 수 없어요.'))
  return { chatId: identifier(value.chatId), value: value.value }
}

// What became of a choice (§10-8's table). closed: the setting is no longer this account's to make there; kept: it is as it was.
export interface NewMemberHistoryResult { outcome: 'saved' | 'closed' | 'kept'; message: string }
export function newMemberHistoryRefused(reason: string): NewMemberHistoryResult {
  switch (reason) {
    case 'NOT_OWNER': return { outcome: 'closed', message: tr('방장만 바꿀 수 있어요.') }
    case 'SETTING_OFF': case 'NOT_GROUP': return { outcome: 'closed', message: tr('지금은 바꿀 수 없어요.') }
    case 'ACCOUNT_CHANGED': return { outcome: 'closed', message: '' }
    case 'ROOM_TOO_LARGE': return { outcome: 'kept', message: tr('지금은 바꿀 수 없어요.') }
    default: return { outcome: 'kept', message: tr('바꾸지 못했어요. 연결을 확인해 주세요.') }
  }
}
