import { backgroundPhotoId } from './chat-background'
import { validChatTitle } from './chat-title'
import { identifier, object } from './validation'
import { tr } from './i18n'
// gaps-4 #13: an auto-delete period chosen in the new-group step (tdesktop GroupInfoBox ttlPeriod, add_contact_box.cpp
// :630-652 · :716-720 · :740-744) — off, 1 day, 7 days or 1 month, as createMorseGroup takes them (3600 · 86400 · 604800 ·
// 2592000 · 31536000; tdesktop's month is 31 days, the server's 30). None given: the account's default, as before.
// P2 gaps-74 A3: and a year — tdesktop's group box opens the whole period box, up to 365 days (menu_ttl.cpp:168-185).
export const newGroupAutoDeleteChoices: readonly number[] = [0, 86400, 604800, 2592000, 31536000]
export interface GroupCreateRequest { chatId: string; name: string; participantUids: string[]; autoDeleteSeconds?: number }
export type GroupCreateState = 'prepared' | 'submitted' | 'confirmed' | 'rejected'
export interface PendingGroup extends GroupCreateRequest { state: GroupCreateState }
export interface GroupCreateSnapshot { status: 'loading' | 'ready' | 'error'; busy: boolean; pending: PendingGroup | null; message: string }
export interface GroupCreateAction { chatId: string; state: GroupCreateState; action: 'send' | 'check' | 'dismiss' }
export function groupCreateRequest(raw: unknown): GroupCreateRequest {
  const value = object(raw)
  if (Object.keys(value).some(key => !['chatId', 'name', 'participantUids', 'autoDeleteSeconds'].includes(key)) || typeof value.name !== 'string' ||
    (value.autoDeleteSeconds !== undefined && (typeof value.autoDeleteSeconds !== 'number' || !newGroupAutoDeleteChoices.includes(value.autoDeleteSeconds))) ||
    !validChatTitle(value.name) || !Array.isArray(value.participantUids) || value.participantUids.length < 1 || value.participantUids.length > 99) throw new Error(tr('그룹 이름은 1~128자, 연락처는 1~99명을 선택해 주세요.'))
  const participants = value.participantUids.map(identifier)
  if (new Set(participants).size !== participants.length) throw new Error(tr('중복된 멤버를 확인해 주세요.'))
  return { chatId: backgroundPhotoId(value.chatId), name: value.name.trim(), participantUids: participants.sort(),
    ...(typeof value.autoDeleteSeconds === 'number' ? { autoDeleteSeconds: value.autoDeleteSeconds } : {}) }
}
export function groupCreateAction(raw: unknown): GroupCreateAction {
  const value = object(raw)
  if (Object.keys(value).some(key => !['chatId', 'state', 'action'].includes(key)) || !['prepared', 'submitted', 'confirmed', 'rejected'].includes(String(value.state)) || !['send', 'check', 'dismiss'].includes(String(value.action))) throw new Error(tr('그룹 생성 기록을 다시 확인해 주세요.'))
  return { chatId: backgroundPhotoId(value.chatId), state: value.state as GroupCreateState, action: value.action as GroupCreateAction['action'] }
}
