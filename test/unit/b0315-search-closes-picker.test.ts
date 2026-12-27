import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// Bundle 0315 security pass P3 (reports/desktop/2026-12-03-0315-bundle-security.md; #143): a tone picker open over the
// grid stayed open when typed words put the results in the grid's place — its tones then went in for a cell no longer
// shown. A change of the search closes it, as tdesktop's emoji list closes its picker when it is filtered
// (EmojiListWidget::applyNextSearchQuery hides the picker, emoji_list_widget.cpp).
test('S-1 the search changing closes an open tone picker', () => {
  const panel = readFileSync('src/renderer/src/history/entity-panel.tsx', 'utf8')
  assert.match(panel, /useEffect\(\(\) => \{ setPicker\(null\) \}, \[search\.query\]\)/)
})
