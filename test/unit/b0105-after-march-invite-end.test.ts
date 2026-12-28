// Carried from the line after March (tests of 28cccdccd).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'

// P2 gaps-64 = gaps-49 3-2 (review 13:45 «S0 넷»): a new group invite link started at «1일»; tdesktop's starts with no end
// (edit_invite_link.cpp:143 · :460-470). 0 is already a choice the server takes (groupInviteExpiries; the group's own link
// is made with 0, session.ts createGroupInvite).

test('G64-49-3-2 a new group invite link starts with «끝 없음»', () => {
  assert.match(readFileSync('src/renderer/src/boxes/group-invite-box.tsx', 'utf8'), /const \[expires, setExpires\] = useState\(0\)/)
  assert.ok(readFileSync('src/shared/group-invite.ts', 'utf8').includes('export const groupInviteExpiries: readonly number[] = [3600, 86400, 604800, 0]'))
})
