// Carried from the line after March (test of c7899dfb2).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
// P2 gaps-66 S2: with words in the list's search field and a side panel open, Esc closed the panel, not the search. tdesktop's Escape in the search
// field cancels the search first (dialogs_widget.cpp:4769-4770 → :3013-3014). A letter still being put together is the input method's to cancel.
test('Esc in the list\'s search field with words in it clears the search first', () => {
  const list = readFileSync('src/renderer/src/dialogs/dialogs-widget.tsx', 'utf8')
  assert.match(list, /if \(event\.key === 'Escape' && recentShown\) \{ event\.preventDefault\(\); setRecentOpen\(false\) \}\n\s*(?:\/\/[^\n]*\n\s*)*else if \(event\.key === 'Escape' && query && !event\.nativeEvent\.isComposing\) \{ event\.preventDefault\(\); event\.stopPropagation\(\); controller\.setQuery\(''\);[^\n]*\}/)
})
