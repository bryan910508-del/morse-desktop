import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// P2 gaps-16 ★1 (reports/desktop/2026-12-06-p2-gaps-16.md, overnight) @42f8a36d4: the chat header's typing line takes the typing colour
// whoever types — a 1:1's «입력 중...» and a group's «민수님이 입력 중...» alike (top_bar_widget.cpp:591-597 · :744-757,
// historyStatusFgTyping for every send action).
test('G16A-1 the header\'s typing line is coloured in a group too', () => {
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  // P2 gaps-20 ★13: the connecting line comes first (it turns); the typing line's class is unchanged.
  assert.match(widget, /className=\{`ellipsis\$\{connecting \? ' connecting' : typing && subtitle === typing \? ' typing' : /)
  assert.doesNotMatch(widget, /typing && subtitle === tr\('입력 중\.\.\.'\) \? ' typing'/)
})
