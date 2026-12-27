import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// P2 gaps-13 ★3 (reports/desktop/2026-12-06-p2-gaps-13.md, overnight «더») @42f8a36d4: an edit emptied and saved asks to delete the
// message (history_widget.cpp:5596-5604 → DeleteMessagesBox) and the edit stays while the box is open; unchanged words end the edit.
test('G13B-1 an emptied edit opens the delete box; unchanged words end the edit as before', () => {
  const compose = readFileSync('src/renderer/src/history/compose.tsx', 'utf8')
  assert.match(compose, /editing: ChatMessage \| null; onCancelEdit\(\): void; onEditAgain\(message: ChatMessage\): void; onRemoveEdited\(message: ChatMessage\): void; onEditLast\(\): void; onSent\(\): void/)
  assert.match(compose, /if \(!next\) \{ onRemoveEdited\(editing\); return \}\n\s*if \(next === editing\.text\.trim\(\)\) \{ onCancelEdit\(\); return \}/)
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(widget, /onRemoveEdited=\{message => \{ void removeMessages\(\[message\]\) \}\}/)
})
