// Carried from the line after March (tests of 092d7902).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'

// Decide-86 R3 (review 08:4x; gaps-77 R3): a withdrawn account's row in the reactions list could still be pressed and opened a
// person panel; iOS does not let it be pressed (MorseReactionParticipants.swift:224). Now the room's withdrawn members (a group's
// withdrawnUids, a 1:1's deleted peer) are rows only, in both lists.
test('D86-R3 a withdrawn account\'s row in the reactions list is not pressed', async () => {
  const people = readFileSync('src/renderer/src/history/reaction-people.tsx', 'utf8')
  assert.match(people, /export function withdrawnIn\(dialog: Pick<DialogSummary, 'kind' \| 'participantUids' \| 'peerDeleted' \| 'withdrawnUids'> \| null, self: string\): Set<string>/)
  assert.equal((people.match(/people && user\.uid !== self && !gone\.has\(user\.uid\) \?/g) ?? []).length, 2)
  const { withdrawnIn } = await import('../../src/renderer/src/history/reaction-people')
  assert.deepEqual([...withdrawnIn({ kind: 'direct', participantUids: ['me', 'p'], peerDeleted: true }, 'me')], ['p'])
  assert.deepEqual([...withdrawnIn({ kind: 'group', participantUids: ['me', 'a'], withdrawnUids: ['b'] }, 'me')], ['b'])
  assert.deepEqual([...withdrawnIn(null, 'me')], [])
  assert.match(readFileSync('src/renderer/src/history/message.tsx', 'utf8'), /showReactionPeople\(reaction\.emoji, reaction\.count, reaction\.users, accountUid, !layout\.roomOnly, chatId\)/)
  assert.match(readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8'), /showAllReactionPeople\(reacted, accountUid, !owner\?\.discussion, chatId\)/)
})
