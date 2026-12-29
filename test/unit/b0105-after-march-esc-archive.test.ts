// Carried from the line after March (tests of f8c4a762).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'

// P2 gaps-68 D13 (reports/desktop/2026-12-16-p2-gaps-67.md D13): Esc with the focus in the chat list closed the open chat.
// tdesktop's list Esc (Dialogs::Widget::escape, dialogs_widget.cpp:3013-3045) clears the search, then closes an open folder
// (the archive), and with a chat open only gives the chat the focus (dialogsCancelled → mainwidget.cpp:1203-1209
// _history->activate()) — also right after the search was cleared.
test('G68-D13 Esc from the chat list keeps the chat open and gives it the focus; the archive closes first', () => {
  const window = readFileSync('src/renderer/src/window/main-window.tsx', 'utf8')
  assert.match(window, /if \(state\.dialogsQuery\) \{ controller\.setQuery\(''\); return true \}\n(?:\s*\/\/[^\n]*\n)*\s*const inList = Boolean\(document\.activeElement\?\.closest\('\.dialogs'\)\)\n\s*if \(state\.deleted && [^\n]*\n\s*if \(inList && state\.archived\) \{ controller\.setArchived\(false\); return true \}\n\s*if \(inList && state\.chatId && document\.querySelector\('textarea\[data-composer\]:not\(:disabled\)'\)\) \{ controller\.focusComposer\(\); return true \}\n\s*if \(state\.chatId \|\| state\.channelId\) \{ controller\.closeChat\(\); return true \}/)
  const list = readFileSync('src/renderer/src/dialogs/dialogs-widget.tsx', 'utf8')
  assert.match(list, /else if \(event\.key === 'Escape' && query && !event\.nativeEvent\.isComposing\) \{ event\.preventDefault\(\); event\.stopPropagation\(\); controller\.setQuery\(''\); if \(ui\(\)\.chatId\) controller\.focusComposer\(\) \}/)
})
