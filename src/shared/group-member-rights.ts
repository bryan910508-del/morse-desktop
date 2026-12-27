import { identifier, object } from './validation'
import { tr } from './i18n'

// #100 ③ (contracts/group-member-rights.md · group-permissions.md, review 12-04 23:28): a plain private group's default rights,
// chats/{c}.memberRights.{pinMessages, changeInfo} — tdesktop's default restrictions PinMessages · ChangeInfo
// (data/data_chat_participant_status.h:27 · :33, judged in PeerData::amRestricted data/data_peer.cpp:1750-1803). No field
// is open (Telegram's new group, and every room written before), only the creator changes them, and a public group or a
// channel's discussion never reads them (the creator only · the channel's rights, tdesktop :1785-1787).
export interface MemberRights { pinMessages: boolean; changeInfo: boolean }
export const openMemberRights: MemberRights = { pinMessages: true, changeInfo: true }

// Name · photo · announcement (Telegram's change_info). A public group's info is the creator's once the switch is on
// (review 23:28 정함 3 — the same release that turns it on); before that a public group keeps today's rule.
export interface InfoRoom { kind: string; discussion?: boolean; publicGroup?: boolean; createdBy?: string; memberRights?: MemberRights }
export function canChangeGroupInfo(room: InfoRoom | null | undefined, uid: string, strictPublic: boolean): boolean {
  if (!room || room.kind !== 'group' || room.discussion) return false
  if (room.createdBy === uid) return true
  if (room.publicGroup) return !strictPublic
  return room.memberRights?.changeInfo !== false
}

export interface MemberRightsEdit { id: string; requestId: string; chatId: string; version: string; pinMessages: boolean; changeInfo: boolean }
export interface MemberRightsResult { outcome: 'saved' | 'rejected' | 'uncertain'; message: string }
export function memberRightsEdit(raw: unknown): MemberRightsEdit {
  const value = object(raw)
  if (Object.keys(value).some(key => !['id', 'requestId', 'chatId', 'version', 'pinMessages', 'changeInfo'].includes(key)) ||
    typeof value.version !== 'string' || !/^\d{1,12}:\d{1,9}$/.test(value.version) ||
    typeof value.pinMessages !== 'boolean' || typeof value.changeInfo !== 'boolean') throw new Error(tr('최신 그룹 정보에서 멤버 권한을 다시 선택해 주세요.'))
  return { id: identifier(value.id), requestId: identifier(value.requestId), chatId: identifier(value.chatId), version: value.version,
    pinMessages: value.pinMessages, changeInfo: value.changeInfo }
}
