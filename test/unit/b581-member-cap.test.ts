import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { defaultMemberLimits, groupRoomLeft, memberCapOf, memberLimitsFrom } from '../../src/shared/member-limits'
import { callableAnswer, MorseCallableFailure } from '../../src/main/network/morse-callable'
import { groupFullOf } from '../../src/main/network/group-members-api'
import { groupFullText } from '../../src/main/api/groups'

// B581 (contracts/B581-member-cap.md §1 · §3 · §4 · §7, review 19:4x; Android c1cd7af5 MemberLimitsJvmTest).
const refusal = (status: string, details?: Record<string, unknown>): MorseCallableFailure => {
  try { callableAnswer(false, JSON.stringify({ error: { status, message: 'x', ...(details ? { details } : {}) } })) } catch (error) { return error as MorseCallableFailure }
  throw new Error('no refusal')
}

test('app_config/limits counts only whole numbers of 1 or more; anything else is a group of 100 and no discussion cap', () => {
  assert.deepEqual(memberLimitsFrom(null), { groupMembersMax: 100, discussionMembersMax: null })
  assert.deepEqual(memberLimitsFrom({ fields: {} }), defaultMemberLimits)
  assert.deepEqual(memberLimitsFrom({ fields: { groupMembersMax: { integerValue: '50' }, discussionMembersMax: { integerValue: '1200' } } }), { groupMembersMax: 50, discussionMembersMax: 1200 })
  assert.equal(memberCapOf({ doubleValue: 3 }), 3, 'a Firestore 3.0 is whole')
  for (const value of [{ doubleValue: 3.5 }, { stringValue: '3' }, { integerValue: '0' }, { integerValue: '-2' }, { doubleValue: Number.NaN }, { booleanValue: true }, null, 7])
    assert.equal(memberCapOf(value), null, JSON.stringify(value))
  assert.deepEqual(memberLimitsFrom({ fields: { groupMembersMax: { stringValue: '3' }, discussionMembersMax: { integerValue: '0' } } }), defaultMemberLimits)
})

test('a pick never goes past the cap (creator and members counted) nor past the 99 one request carries', () => {
  assert.equal(groupRoomLeft(100, 1), 99)
  assert.equal(groupRoomLeft(100, 40), 60)
  assert.equal(groupRoomLeft(5, 7), 0, 'a group above a lowered cap takes no one')
  assert.equal(groupRoomLeft(500, 1), 99)
})

test('a full group says how many it holds: the cap the server names, or 100 from an older server', () => {
  const now = refusal('RESOURCE_EXHAUSTED', { reason: 'members-full', limit: 40 })
  assert.equal(now.limit, 40); assert.equal(groupFullOf(now), 40)
  assert.match(groupFullText(groupFullOf(now)!), /40/)
  const older = refusal('RESOURCE_EXHAUSTED')
  assert.equal(groupFullOf(older), 0)
  assert.match(groupFullText(0), /100/)
  assert.equal(groupFullOf(refusal('INVALID_ARGUMENT')), null)
  assert.equal(groupFullOf(new Error('x')), null)
})

test('the full refusals and the subscription answer reach the words the contract gives', () => {
  const discussion = refusal('FAILED_PRECONDITION', { reason: 'discussion-full', limit: 1200 })
  assert.equal(discussion.reason, 'discussion-full'); assert.equal(discussion.delivery, 'answered')
  const sync = readFileSync('src/main/network/channel-discussion-sync.ts', 'utf8')
  assert.match(sync, /error\.status === 'FAILED_PRECONDITION' && error\.reason === 'discussion-full'/)
  const join = readFileSync('src/main/accounts/channel-discussion-join.ts', 'utf8')
  assert.match(join, /if \(full\) this\.value\.message = tr\('이 토론방은 인원이 다 찼어요\. 채널 글은 계속 받아볼 수 있어요\.'\)/)
  const membership = readFileSync('src/main/network/channel-membership-api.ts', 'utf8')
  assert.match(membership, /if \(result\.status === 'joined'\) return result\.discussion === 'full' \? 'joined-discussion-full' : 'joined'/)
  const box = readFileSync('src/renderer/src/channels/channel-discovery-box.tsx', 'utf8')
  assert.match(box, /result === 'joined-discussion-full' \? tr\('채널을 구독했어요\. 토론방은 인원이 다 차서 들어갈 수 없어요\.'\)/)
  const groups = readFileSync('src/renderer/src/boxes/group-boxes.tsx', 'utf8')
  assert.match(groups, /const max = groupRoomLeft\(useGroupMembersMax\(accountUid\), 1\)/)
  assert.match(groups, /const max = groupRoomLeft\(useGroupMembersMax\(accountUid\), dialog\.participantUids\.length\)/)
})

test('the info panel offers adding only under the cap; group answers are checked against the room shape, not 100', () => {
  const info = readFileSync('src/renderer/src/info/info-panel.tsx', 'utf8')
  assert.match(info, /const groupCap = useGroupMembersMax\(accountUid\)/)
  assert.match(info, /const capacity = Math\.max\(0, groupCap - dialog\.participantUids\.length\)/)
  for (const file of ['group-members-api', 'group-leave-api', 'group-removal-api']) {
    const source = readFileSync(`src/main/network/${file}.ts`, 'utf8')
    assert.match(source, /result\.participantUids\.length > groupAnswerMembersMax/, file)
    assert.doesNotMatch(source, /participantUids\.length > 100/, file)
  }
})
