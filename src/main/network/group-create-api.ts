import type { GroupCreateRequest } from '../../shared/group-create'
import { identifier, object } from '../../shared/validation'
import type { ReadCredentials } from './firestore-rpc'
import { callMorseFunction, MorseCallableFailure } from './morse-callable'
import { groupFullOf } from './group-members-api'
import { groupLeftOut, type GroupLeftOut } from '../../shared/group-add-privacy'
import { tr } from '../../shared/i18n'
// full: as GroupMembersFailure — createMorseGroup answers resource-exhausted 'members-full' past the cap (B581 §7-2).
export class GroupCreateFailure extends Error {
  constructor(readonly uncertain: boolean, readonly full: number | null = null) { super(uncertain ? tr('그룹 생성 결과를 확인해야 합니다.') : tr('그룹 생성 요청이 거절되었습니다.')) }
}
// gaps-4 #13: what createMorseGroup is sent — the period chosen in the new-group step (0: none), else the account's default
// as before; the server writes it in the same create (morse-release-authority.js:638-640).
export function groupCreatePayload(uid: string, request: GroupCreateRequest, fallback: { seconds: number }): Record<string, unknown> {
  const seconds = request.autoDeleteSeconds ?? fallback.seconds
  return { chatId: request.chatId, name: request.name, participantUids: [uid, ...request.participantUids],
    ...(seconds > 0 ? { autoDeleteSeconds: seconds, autoDeleteMyOnly: false } : {}) }
}
export async function createGroup(auth: ReadCredentials, uid: string, request: GroupCreateRequest, signal: AbortSignal, validate: () => void,
  autoDelete: { seconds: number } = { seconds: 0 }): Promise<GroupLeftOut> {
  let result: Record<string, unknown>
  // Only an outcome the request may have caused is uncertain: one that never left, or that the server refused, is not.
  try {
    result = await callMorseFunction(auth, 'createMorseGroup', groupCreatePayload(uid, request, autoDelete), signal, { validate, limit: 1024 * 1024 })
  } catch (error) { throw new GroupCreateFailure(error instanceof MorseCallableFailure && error.uncertain, groupFullOf(error)) }
  try {
    // Review 11-30 19:3x ③: checked against those asked minus the ones the server left out (missingUids).
    // #171: and of those, the ones left out by their own rule (privacyUids).
    const left = groupLeftOut(result.missingUids, result.privacyUids, request.participantUids), missing = left.missing
    const expected = [uid, ...request.participantUids.filter(id => !missing.includes(id))].sort()
    if (result.chatId !== request.chatId || !Array.isArray(result.participantUids) || result.participantUids.length !== expected.length) throw new Error('Invalid answer')
    const members = result.participantUids.map(identifier).sort()
    if (members.some((id, index) => id !== expected[index])) throw new Error('Invalid answer')
    const info = object(result.participantInfo)
    for (const id of members) object(info[id])
    return left
  } catch { throw new GroupCreateFailure(true) }
}
