import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'

// P2 gaps-28 ★3 (afternoon queue 저녁 덧 ⑤): a saved edit that is refused at once (the main process does not take it)
// leaves the edited words in the field to save again — tdesktop keeps the edit bar and the words until the server answers
// and on a failure only says so (T/history/history_widget.cpp:5626-5661, cited only); Morse closed the edit and lost them.
// A refusal that comes later from the queue stays a toast — but for a message that had changed, which opens the edit again (#456).

test('EK-1 an edit refused at once opens again with the edited words', () => {
  const compose = readFileSync('src/renderer/src/history/compose.tsx', 'utf8')
  assert.match(compose, /void editMessage\(accountUid, target, next\)\.then\(saved => \{ if \(saved \|\| editingRef\.current\?\.id === target\.id\) return; restoredEdits\.set\(target\.id, next\); if \(!editingRef\.current\) onEditAgain\(target\) \}\)/)
  // 0.241.60: the edit under way now, not the one the save was started from.
  assert.equal(compose.match(/const editingRef = useRef\(editing\)\n\s*editingRef\.current = editing\n/g)?.length, 1)
  assert.match(compose, /const words = restoredEdits\.get\(editing\.id\) \?\? editing\.text\n\s*setEditText\(words\); restoredEdits\.delete\(editing\.id\)/)
  assert.match(readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8'), /onEditAgain=\{editAgain\}/)
})
