import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// P2 gaps-20 ★13 (reports/desktop/2026-12-06-p2-gaps-20.md) @42f8a36d4: the chat's top bar said «연결 중…» with nothing moving, so it
// looked stuck — tdesktop draws its connecting state there with an animation before the words
// (history/view/history_view_top_bar_widget.cpp:776-797). The chat list's line already had its spinner (dialogs-widget.tsx); the
// same rule now: a spinner while connecting or updating, none while waiting for the network.
test('G20C-1 the chat top bar\'s connecting line turns, as the chat list\'s does', () => {
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8'), css = readFileSync('src/renderer/src/styles/window.css', 'utf8')
  assert.match(widget, /const connecting = Boolean\(dialog\) && shownConnection !== 'ready' && shownConnection !== 'waiting-network'/)
  assert.match(widget, /\{subtitle && <span className=\{`ellipsis\$\{connecting \? ' connecting' : typing && subtitle === typing \? ' typing'/)
  assert.match(widget, /\}>\{connecting && <Spinner size=\{12\} \/>\}\{subtitle\}<\/span>\}/)
  assert.match(css, /\.top-bar-title span\.connecting \{ display: inline-flex; align-items: center; gap: 6px \}/)
})
