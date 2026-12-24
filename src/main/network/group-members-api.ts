import type { GroupMembersRequest } from '../../shared/group-members'
import { identifier, object } from '../../shared/validation'
import type { ReadCredentials } from './firestore-rpc'
import { callMorseFunction, MorseCallableFailure } from './morse-callable'
import { tr } from '../../shared/i18n'
// full: the group is at its cap (B581: resource-exhausted, details.reason 'members-full'; an older server says only
// resource-exhausted «Group is full.», which Android also takes as full, GroupError.FULL) — the cap it names, 0 when none.
export class GroupMembersFailure extends Error {
  constructor(readonly uncertain: boolean, readonly full: number | null = null) { super(uncertain ? tr('참여자 추가 결과를 확인해야 합니다.') : tr('참여자 추가 요청이 거절되었습니다.')) }
}
export function groupFullOf(error: unknown): number | null {
  return error instanceof MorseCallableFailure && error.delivery === 'answered' && error.status === 'RESOURCE_EXHAUSTED' ? error.limit : null
}
// What a group's answer may hold at most: the shape of the room document Desktop reads (firestore-values decodeDialog
// takes up to 10,000), not the cap in app_config/limits — a lowered cap must not turn a larger group's answer away.
export const groupAnswerMembersMax = 10000
export async function addGroupMembers(auth: ReadCredentials, uid: string, request: GroupMembersRequest, signal: AbortSignal, validate: () => void): Promise<string[]> {
  let result: Record<string, unknown>
  // Only an outcome the request may have caused is uncertain: one that never left, or that the server refused, is not.
  try { result = await callMorseFunction(auth, 'updateMorseGroupMembers', { chatId: request.chatId, addUids: request.addUids }, signal, { validate, limit: 1024 * 1024 }) }
  catch (error) { throw new GroupMembersFailure(error instanceof MorseCallableFailure && error.uncertain, groupFullOf(error)) }
  try {
    if (result.ok !== true || !Array.isArray(result.participantUids) || result.participantUids.length < 2 || result.participantUids.length > groupAnswerMembersMax) throw new Error('Invalid answer')
    const members = result.participantUids.map(identifier)
    // ③: checked against those asked minus the ones the server left out.
    const missing = missingOf(result.missingUids, request.addUids), added = request.addUids.filter(id => !missing.includes(id))
    if (new Set(members).size !== members.length || ![uid, ...added].every(id => members.includes(id))) throw new Error('Invalid answer')
    const info = object(result.participantInfo)
    for (const id of added) object(info[id])
    return missing
  } catch { throw new GroupMembersFailure(true) }
}
// Review 11-30 19:3x ③ (server #7 0c6a6e06): the people the server left out — blocked either way with the one adding them —
// named in the answer's missingUids, as Telegram's messages.invitedUsers names missing_invitees (tdesktop
// add_participants_box.cpp:1105 → ChatInviteForbidden). An older server's answer has none.
export function missingOf(raw: unknown, asked: readonly string[]): string[] {
  if (raw === undefined || raw === null) return []
  if (!Array.isArray(raw) || raw.length > asked.length) throw new Error('Invalid answer')
  const missing = raw.map(identifier)
  if (new Set(missing).size !== missing.length || missing.some(id => !asked.includes(id))) throw new Error('Invalid answer')
  return missing
}
