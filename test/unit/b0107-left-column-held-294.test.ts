import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// #294 (나) (review 12-17 00:1x): in one column (a window under 640 px) a room took the list's place by unmounting it, so
// coming back mounted it anew — measured on Phase1 (reports/desktop/2026-12-14-294b-phase1-frames) one empty frame,
// and the virtual list measured again from its top. tdesktop hides its dialogs widget there and shows the same one
// again (mainwidget.cpp:1716-1718 `_dialogs->hide()` · :1700-1709 `_dialogs->showFast()`), its rows and scroll kept;
// its list keeps taking its shortcuts while hidden (dialogs_inner_widget.cpp:6234-6242 asks no visibility).
const window = readFileSync('src/renderer/src/window/main-window.tsx', 'utf8')
const css = readFileSync('src/renderer/src/styles/window.css', 'utf8')

test('in one column with a room open the list stays mounted, held out of sight and out of reach', () => {
  assert.match(window, /const holdLeft = oneColumn && hasMain/)
  assert.match(window, /\{\(showLeft \|\| holdLeft\) && <aside className=\{`column-left\$\{holdLeft \? ' held' : ''\}`\} data-region inert=\{holdLeft\} aria-hidden=\{holdLeft \|\| undefined\}/)
  assert.match(window, /\{showLeft && showMain && <ColumnResizer left=\{left\} \/>\}/, 'no resizer beside a held list')
  assert.match(window, /leftmost=\{!showLeft\}/, 'the room is still the leftmost column')
})

test('a held list keeps its box (its scroll and measured rows) but draws nothing and takes no room', () => {
  assert.match(css, /\.window\.one-column \.column-left\.held \{ position: fixed; inset: 0; visibility: hidden; pointer-events: none \}/)
})
