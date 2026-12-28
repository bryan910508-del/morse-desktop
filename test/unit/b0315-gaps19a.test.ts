import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// P2 gaps-19 ★2 (reports/desktop/2026-12-06-p2-gaps-19.md) @42f8a36d4: a message's menu ends with who reacted — «N명 반응», opening every
// person with their reaction (history_view_context_menu.cpp:1940-1942 · :2508 AddWhoReactedAction → showAllChosen; lng_context_seen_reacted,
// ui/controls/who_reacted_context_action.cpp). Morse showed one reaction's people only, from that chip's own right click.
test('G19A-1 the message menu offers everyone who reacted, each with their reaction', () => {
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(widget, /const reacted = message\.reactions\.filter\(item => item\.users\?\.length\)/)
  assert.match(widget, /reacted\.length \? \{ label: tr\('\{0\}명 반응', \[reactedCount\(reacted\)\]\), icon: <Heart size=\{18\} \/>, onSelect: \(\) => showAllReactionPeople\(reacted, accountUid, !owner\?\.discussion(?:, chatId)?\) \} : null/)
  const people = readFileSync('src/renderer/src/history/reaction-people.tsx', 'utf8')
  assert.match(people, /export function showAllReactionPeople\(/)
  assert.match(people, /export function reactedCount\(/)
})

test('G19A-2 the count and the rows: every person once per reaction, the count the reactions\' total', async () => {
  const people = readFileSync('src/renderer/src/history/reaction-people.tsx', 'utf8')
  assert.match(people, /reactions\.flatMap\(reaction => \(reaction\.users \?\? \[\]\)\.map\(user => \(\{ \.\.\.user, emoji: reaction\.emoji \}\)\)\)/)
  assert.match(people, /reactions\.reduce\(\(sum, reaction\) => sum \+ reaction\.count, 0\)/)
})
