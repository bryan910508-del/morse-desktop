import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { presenceTargets } from '../../src/shared/presence'

// backlog #74 ③ 관찰 3 (review 11-29 14:5x — 2-18, as iOS a2b23b8b): the share box opens over the open chat, so its one
// chosen 1:1 — whose shown last seen offers «온라인시 보내기» — comes before the open group's members in the open side's
// 48 places. Behind them, a group of 48 others pushed it out and took the offer away.
const group = Array.from({ length: 48 }, (_, i) => `g${i}`)

test('the share box\'s person keeps a place over a big group\'s room', () => {
  const presence = readFileSync('src/main/accounts/presence.ts', 'utf8')
  assert.match(presence, /const surfaceOrder: PresenceSurface\[\] = \['share', 'chat', 'profile', 'members', 'dialogs', 'contacts'\]/)
  // In that order the open side keeps the share box's person; in the old one it fell off the end.
  assert.ok(presenceTargets([['s1'], group], []).includes('s1'))
  assert.ok(!presenceTargets([group, ['s1']], []).includes('s1'))
})
