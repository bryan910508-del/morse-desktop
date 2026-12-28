import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// In a window with no room for a third column the room's search lies over the room itself (main-window.tsx third-layer). A result pressed went to its
// message behind the list: nothing seemed to happen, and closing the search to look at the message lost the search. Seen in the browser at 380 wide.
const read = (path: string): string => readFileSync(`src/renderer/src/${path}`, 'utf8')
const panel = read('history/chat-search.tsx'), css = read('styles/info.css')

test('gone to a result, a step or a date, the list over the room is put away', () => {
  assert.match(panel, /const fold = \(\): void => \{ if \(section\.current\?\.closest\('\.third-layer'\)\) \{ setFolded\(true\); input\.current\?\.focus\(\) \} \}/)
  assert.match(panel, /onClick=\{\(\) => \{ setCurrent\(index \+ 1\); fold\(\); void jump\(hit\.id\) \}\}/)
  assert.match(panel, /if \(next\.kind !== 'none'\) fold\(\)/)
  assert.match(panel, /onClick=\{\(\) => \{ fold\(\); dateJump\(\) \}\}/)
})
test('the first result is gone to by itself with the list left in view', () => { assert.match(panel, /current === 0\) \{ setCurrent\(1\); void jump\(value\.hits\[0\]!\.id\) \}/) })
test('the count, the field and a new search bring the list back', () => {
  assert.match(panel, /className="side-note search-list-back" aria-expanded=\{false\} onClick=\{\(\) => setFolded\(false\)\}/)
  assert.match(panel, /side-search" onClick=\{\(\) => setFolded\(false\)\}/)
  assert.match(panel, /typed\.current = true; setFolded\(false\)/)
  assert.match(panel, /setCurrent\(0\); setFolded\(false\); waiting\.current = 0/)
})
test('folded, the room behind is seen and can be pressed; in a column of its own nothing is folded', () => {
  assert.match(css, /\n\.third-layer:has\(\.side-panel\[data-folded\]\) \{ background: none; pointer-events: none \}/)
  assert.match(css, /\n\.third-layer-panel:has\(> \.side-panel\[data-folded\]\) \{ bottom: auto; pointer-events: auto \}/)
  for (const line of css.split('\n').filter(line => line.includes('[data-folded]'))) assert.ok(line.startsWith('.third-layer'), line)
  assert.match(css, /\n\.search-list-back \{ display: none;/)
})
// The info over the room hid the message «메시지로 이동» went to in the same way.
test('«메시지로 이동» from the info over the room closes the info', () => {
  assert.match(read('info/shared-media.tsx'), /jumpSearch\(accountUid, chatId, id, messageId\); controller\.uncover\(\) \}/)
})
