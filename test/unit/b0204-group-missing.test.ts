import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { missingOf } from '../../src/main/network/group-members-api'

// Review 11-30 19:3x ③ (server #7 0c6a6e06, 1-19): createMorseGroup and updateMorseGroupMembers now leave out a person
// blocked either way with the one adding them and name them in the answer's `missingUids` — Telegram answers an invite
// with messages.invitedUsers' missing_invitees and shows ChatInviteForbidden (tdesktop add_participants_box.cpp:1105,
// api_chat_participants.cpp:582 · :614; TI AddPeerMember.swift:72-104 forbiddenPeers). Desktop wanted every person asked
// for in the answer, so such an answer read as «결과 모름» — the add ended «다시 시도해 주세요» (groups.ts:75), again on
// every press. Now the answer is checked against «asked − missingUids», and the box says how many could not be added.

test('③-a missingUids: a subset of those asked, each once; an older answer has none; anything else is no answer', () => {
  assert.deepEqual(missingOf(undefined, ['a', 'b']), [])
  assert.deepEqual(missingOf(['b'], ['a', 'b']), ['b'])
  assert.throws(() => missingOf(['c'], ['a', 'b']))
  assert.throws(() => missingOf(['b', 'b'], ['a', 'b']))
  assert.throws(() => missingOf('b', ['a', 'b']))
})

test('③-b create and add check the answer against those asked minus the missing, and carry the missing on', () => {
  const create = readFileSync('src/main/network/group-create-api.ts', 'utf8'), add = readFileSync('src/main/network/group-members-api.ts', 'utf8')
  // #171 (b0301-group-add-privacy): the same check now reads privacyUids beside it (groupLeftOut).
  assert.match(create, /const left = groupLeftOut\(result\.missingUids, result\.privacyUids, request\.participantUids\), missing = left\.missing/)
  assert.match(create, /const expected = \[uid, \.\.\.request\.participantUids\.filter\(id => !missing\.includes\(id\)\)\]\.sort\(\)/)
  assert.match(add, /const left = groupLeftOut\(result\.missingUids, result\.privacyUids, request\.addUids\), missing = left\.missing, added = request\.addUids\.filter\(id => !missing\.includes\(id\)\)/)
  const api = readFileSync('src/main/api/groups.ts', 'utf8')
  assert.match(api, /export interface GroupOutcome \{ result: GroupResult; missing: string\[\]; privacy: string\[\] \}/)
  const box = readFileSync('src/renderer/src/boxes/group-boxes.tsx', 'utf8')
  // #171: those left out by their own rule get the link box instead; the count is of the rest. #903: only while links are on — else all are counted.
  assert.match(box, /told = missing\.length - \(links \? privacy\.length : 0\)/); assert.match(box, /controller\.toast\(tr\('\{0\}명은 이 그룹에 추가할 수 없었어요\.', \[told\]\)\)/)
  assert.equal((box.match(/tellLeftOut\(accountUid, /g) ?? []).length, 2)
})
