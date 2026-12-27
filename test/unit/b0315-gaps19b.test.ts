import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// P2 gaps-19 ★3 (reports/desktop/2026-12-06-p2-gaps-19.md) @42f8a36d4: the quick reaction is chosen from the reaction selector itself — the
// recent ones, then the full list (reactions_settings_box.cpp:698-707 TabbedSelector Full/RecentReactions). Morse's server takes any emoji as a
// reaction and its own «반응 더 보기» lists every emoji (history-widget.tsx ReactionPanel), but «빠른 반응» offered only the eight and the recent.
test('G19B-1 «빠른 반응» offers the recent ones, then every emoji, as «반응 더 보기» does', () => {
  const box = readFileSync('src/renderer/src/settings/settings-box.tsx', 'utf8')
  const quick = box.slice(box.indexOf('function QuickReactionBox'), box.indexOf('function QuickReactionBox') + 2200)
  assert.match(quick, /useState\(\(\) => expandedReactions\(\[\.\.\.reactionFallback, \.\.\.readRecentReactions\(accountUid\)\], emojiList as string\[\]\)\)/)
  assert.match(quick, /tr\('최근 반응'\)/)
  assert.match(quick, /sections\.all\.map\(emoji => button\(emoji, emoji\)\)/)
  assert.doesNotMatch(quick, /const choices = /)
})
