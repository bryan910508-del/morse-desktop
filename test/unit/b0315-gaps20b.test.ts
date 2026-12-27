import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// P2 gaps-20 ★11 (reports/desktop/2026-12-06-p2-gaps-20.md) @42f8a36d4: every short drop of the connection pushed the whole chat list
// 26 px down and back — the «연결 중…» line sat above the rows — so a row about to be clicked moved away. tdesktop floats its
// connecting state at the bottom left of the chats column, over the list, sliding in and out (ConnectionState::createWidget,
// window/window_connecting_widget.cpp:265-267; dialogs_widget.cpp:1660).
test('G20B-1 the connection state floats at the bottom left of the chats column and moves no row', () => {
  const css = readFileSync('src/renderer/src/styles/dialogs.css', 'utf8')
  // #455 (the user 12-21) has the place: over the foot of the list, as wide as it (b0107-connection-bar-455).
  assert.match(css, /\.dialogs-connection \{\n\s+position: absolute; left: 12px; right: 12px; bottom: 12px;/)
  assert.match(css, /\.dialogs-connection \{[^}]*pointer-events: none/)
  assert.match(css, /@keyframes dialogs-connection-in \{/)
  assert.doesNotMatch(css, /\.dialogs-connection \{ display: flex; align-items: center; gap: 8px; height: 26px; padding: 0 16px;/)
})
