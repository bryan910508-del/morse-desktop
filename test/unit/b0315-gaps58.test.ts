import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { reactionsFromMap } from '../../src/main/network/firestore-values'

// P2 gaps-58 (night queue «스스로», reports/desktop/2026-12-15-p2-gaps-58.md): edit · reactions — S, no new words.

// E1: ↑ in an empty field opened an older own message while off the latest (newer not loaded) or while the last one was still
// going; tdesktop only scrolls up then (history/history_widget.cpp:9276-9293 · history/history.cpp:3871-3874).
test('G58-E1 ↑ in an empty field scrolls, off the latest or with a message still going', () => {
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(widget, /const tail = \[\.\.\.entries\]\.reverse\(\)\.find\(entry => entry\.kind === 'message' \|\| entry\.kind === 'local'\)\n\s*if \(history\.newerAvailable \|\| \(tail\?\.kind === 'local' && !deliveryFailed\(tail\.item\.state\)\)\) \{ scroll\.current\?\.scrollBy\(\{ top: -historyKeyStep \}\); return \}/)
})

// R1: the chips' order counted one's own reaction, so a chip pressed moved under the pointer once the server's copy came;
// tdesktop orders by the count without one's own (history/view/reactions/history_view_reactions.cpp:190-206).
test('G58-R1 the reaction chips order without one\'s own, so a pressed chip stays', () => {
  const chips = reactionsFromMap({ '👍': ['me', 'a'], '❤️': ['b'] }, 'me')!
  assert.deepEqual(chips.map(chip => chip.emoji), ['❤️', '👍'])
  const two = reactionsFromMap({ '👍': ['a', 'b'], '❤️': ['c'] }, 'me')!
  assert.deepEqual(two.map(chip => chip.emoji), ['👍', '❤️'])
})
