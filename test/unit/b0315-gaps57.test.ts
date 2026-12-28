import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// P2 gaps-57 (night queue «스스로», reports/desktop/2026-12-15-p2-gaps-57.md): contacts box · main menu — S, no new words.
const read = (path: string): string => readFileSync(path, 'utf8')

// 1-1: a search typed while scrolled down left the results off screen; tdesktop's list goes to its top (peer_list_box.cpp:246-249).
test('G57-1-1 a contacts search moves the list to its top', () => {
  const box = read('src/renderer/src/boxes/contacts-box.tsx')
  assert.match(box, /onChange=\{event => \{ setQuery\(event\.target\.value\); listRef\.current\?\.scrollTo\(\{ top: 0 \}\) \}\}/)
  assert.match(box, /<div ref=\{listRef\} className="peer-list tall">/)
})

// 3-1: the name and @id took no press; tdesktop's accounts toggle covers the name line across the panel
// (window_main_menu.cpp:625-633 · :830-834).
test('G57-3-1 the main menu\'s name line opens the accounts list', () => {
  assert.match(read('src/renderer/src/window/main-menu.tsx'), /<button type="button" className="main-menu-account" aria-expanded=\{accounts\} onClick=\{toggleAccounts\}><strong className="ellipsis">\{name\}<\/strong>/)
})
