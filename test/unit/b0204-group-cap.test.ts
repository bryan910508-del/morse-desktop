import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AccountSession } from '../../src/main/accounts/session'
import { groupLeaveRequest } from '../../src/shared/group-leave'
import { documents } from '../../src/main/network/firestore-values'

// Review 11-30 12:4x (나) (the Android R2 question, reports/desktop/2026-11-30-0107-release-review.md §덧 10:2x ④): 0.241.55
// reads app_config/limits groupMembersMax for the group boxes (B581 §1 · §8), but main still refused an add past 100 and a
// leave from a group above 100 (a discussion above 101). tdesktop takes the cap from the server's config
// (add_participants_box.cpp:810-811 serverConfig megagroupSizeMax · chatSizeMax, mtproto_config.cpp:243-244). Leaving is
// not the cap's: «상한을 낮춰도 그 위의 그룹에서 빼기 · 나가기는 된다» (B581 §7) — its bound is the room Desktop reads (10,000).
const members = (count: number) => ['me', ...Array.from({ length: count - 1 }, (_, index) => `u${index}`)]
type Proto = { groupMembersSource(this: unknown, request: unknown): void; resolveDiscussionDeparture(this: unknown, request: unknown): { participantCount: number } }
const proto = AccountSession.prototype as unknown as Proto
function adder(count: number, groupMembersMax: number) {
  return {
    profile: { uid: 'me' }, status: 'ready', memberLimitsValue: { groupMembersMax, discussionMembersMax: null },
    contacts: { ready: true, has: () => true },
    chatRows: new Map([[`${documents}/chats/g1`, { fields: {} }]]),
    index: new Map([['g1', { summary: { id: 'g1', kind: 'group', version: '1:0', title: '모임', participantUids: members(count) } }]])
  }
}
const add = (count: number) => ({ chatId: 'g1', version: '1:0', title: '모임', addUids: Array.from({ length: count }, (_, index) => `n${index}`) })

test('(나)-a adding people follows the group cap last read from app_config/limits, 100 until one is read', () => {
  assert.doesNotThrow(() => proto.groupMembersSource.call(adder(110, 150), add(40)), '110 + 40 within a cap of 150')
  assert.throws(() => proto.groupMembersSource.call(adder(110, 150), add(41)), '110 + 41 past a cap of 150')
  assert.throws(() => proto.groupMembersSource.call(adder(98, 100), add(3)), 'the default 100 still stops 98 + 3')
  assert.doesNotThrow(() => proto.groupMembersSource.call(adder(98, 100), add(2)))
})

const leave = (participantCount: number, discussion = false) => ({ id: '0f6c2a4e-1b3d-4c5e-8f70-123456789abc', chatId: 'g1', version: '1:0', title: '모임', owner: false, participantCount,
  ...(discussion ? { discussion: { channelId: 'ch1', version: '2:0', title: '채널' } } : {}) })

test('(나)-b a group or a discussion above 100 can be left, up to the room Desktop reads', () => {
  assert.equal(groupLeaveRequest(leave(150)).participantCount, 150)
  assert.equal(groupLeaveRequest(leave(150, true)).participantCount, 150)
  assert.equal(groupLeaveRequest(leave(10000)).participantCount, 10000)
  assert.throws(() => groupLeaveRequest(leave(10001)))
  const owner = { profile: { uid: 'me' }, discussionDestination: () => ({ channel: { fields: { name: { stringValue: '채널' } } }, owner: 'x',
    dialog: { summary: { version: '1:0', title: '토론', participantUids: members(150) } } }) }
  assert.equal(proto.resolveDiscussionDeparture.call(owner, { channelId: 'ch1', version: '2:0', chatId: 'g1' }).participantCount, 150)
})
