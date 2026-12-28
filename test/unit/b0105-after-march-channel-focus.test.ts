// Carried from the line after March (tests of 7ebe62e7).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'

// P2 gaps-68 C1: a channel opened leaves the keys nowhere — PageUp/PageDown/Space do not scroll its posts and F6 stops on
// <main>. tdesktop gives an unwritable channel's list the focus (HistoryWidget::setInnerFocus, history_widget.cpp:2635-2655).
// K4: with no chat open (a channel open, or none), «previous chat» is not taken; «next» opens the list's first, as tdesktop's
// jumps with no active row (dialogs_inner_widget.cpp:6267-6280).
test('G68-C1 · K4 a channel\'s posts take the focus; «previous chat» with no chat open does nothing', () => {
  const section = readFileSync('src/renderer/src/channels/channel-section.tsx', 'utf8')
  assert.match(section, /<div className="channel-page" ref=\{scroller\} tabIndex=\{-1\} data-region-focus onScroll=\{onScroll\}>/)
  assert.match(section, /useEffect\(\(\) => \{ scroller\.current\?\.focus\(\{ preventScroll: true \}\) \}, \[channelId\]\)/)
  assert.match(readFileSync('src/renderer/src/styles/channels.css', 'utf8'), /\.channel-page:focus \{ outline: none \}/)
  const window = readFileSync('src/renderer/src/window/main-window.tsx', 'utf8')
  assert.match(window, /const index = list\.findIndex\(dialog => dialog\.id === state\.chatId\)\n(?:\s*\/\/[^\n]*\n)*\s+if \(index < 0 && command === 'previous-dialog'\) return false/)
})
