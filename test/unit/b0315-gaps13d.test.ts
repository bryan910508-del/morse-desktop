import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// P2 gaps-13 #12 (reports/desktop/2026-12-06-p2-gaps-13.md, overnight) @42f8a36d4: ↑ in an empty field edits the last message only while
// no reply is chosen; with a reply (or while editing) it scrolls the history up instead (HistoryWidget::keyPressEvent,
// history_widget.cpp:9267-9273: `_replyTo` → `_scroll->keyPressEvent(e)`).
test('G13D-1 with a reply chosen, ↑ in an empty field scrolls the history; without one it edits the last as before', () => {
  const compose = readFileSync('src/renderer/src/history/compose.tsx', 'utf8')
  assert.match(compose, /else if \(event\.key === 'ArrowUp' && !editing && !value && !event\.shiftKey && !event\.altKey && !event\.ctrlKey && !event\.metaKey\) \{ event\.preventDefault\(\); if \(reply\.selection\) onScrollHistory\?\.\(-1\); else onEditLast\(\) \}/)
  assert.match(compose, /onScrollHistory\?\(direction: -1 \| 1\): void/)
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(widget, /onScrollHistory=\{direction => \{ scroll\.current\?\.scrollBy\(\{ top: direction \* historyKeyStep \}\) \}\}/)
  assert.match(widget, /const historyKeyStep = 48/)
})
