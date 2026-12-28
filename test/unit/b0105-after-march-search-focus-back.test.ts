// Carried from the line after March (tests of 930915eb7).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'

// P2 gaps-85 Q5: closing the search (✕ or Esc) left the focus nowhere; tdesktop gives it back to the message field
// (history_widget.cpp:7128-7133 setInnerFocus). Now both ways hand it to the field.
test('G85-Q5 closing the chat search gives the field its focus back', () => {
  const search = readFileSync('src/renderer/src/history/chat-search.tsx', 'utf8')
  assert.match(search, /<button className="icon-button" aria-label=\{tr\('검색 닫기'\)\} onClick=\{\(\) => \{ controller\.setRight\(null\); controller\.focusComposer\(\) \}\}>/)
  const window = readFileSync('src/renderer/src/window/main-window.tsx', 'utf8')
  assert.match(window, /if \(state\.right\) \{ if \(!panelBack\(\)\) \{ controller\.setRight\(null\); if \(state\.right === 'search'\) controller\.focusComposer\(\) \} return true \}/)
})
