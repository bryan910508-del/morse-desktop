// Carried from the line after March (tests of 0dff5cf7).
import './b384-dom-stub'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import type { MenuEntry } from '../../src/renderer/src/ui/popup-menu'
const labels = (entries: MenuEntry[]): string[] => entries.filter((entry): entry is Exclude<MenuEntry, null | false | 'separator'> => Boolean(entry) && entry !== 'separator').map(entry => (entry as { label: string }).label)

// P2 gaps-65 = gaps-57 (gaps-10 #4's rest, review 09:5x «키보드 앱이라 M 이어도 함»): the contacts box's search took no ↑↓ or
// Enter. tdesktop's peer list moves its selection with the arrows from the search field and Enter opens the chosen one — the
// first when searching and none chosen (peer_list_box.cpp:230-238 · :2540-2554). The order is the one drawn: favourites, then
// the list as sorted.
test('G65-57 the contacts box: ↑↓ choose from the search field, Enter opens the chosen contact', () => {
  const box = readFileSync('src/renderer/src/boxes/contacts-box.tsx', 'utf8')
  assert.match(box, /const ordered = \[\.\.\.\(selfShown \? \[accountUid\] : \[\]\), \.\.\.\[\.\.\.favorites, \.\.\.others\]\.map\(item => item\.uid\)\]/)
  assert.match(box, /const \[picked, setPicked\] = useState<string \| null>\(null\)/)
  assert.match(box, /className=\{`peer-row\$\{contact\.uid === picked \? ' selected' : ''\}`\} data-uid=\{contact\.uid\}/)
  assert.match(box, /if \(composingKey\(event\.nativeEvent\)\) return\n\s+if \(event\.key === 'ArrowDown' \|\| event\.key === 'ArrowUp'\) \{ event\.preventDefault\(\); setPicked\(pickStep\(ordered, picked, event\.key === 'ArrowDown' \? 1 : -1\)\); return \}/)
  assert.match(box, /if \(event\.key === 'Enter'\) \{ const uid = picked \?\? \(query \? ordered\[0\] : undefined\); if \(uid\) \{ event\.preventDefault\(\); openRow\(uid\) \} return \}/)
  assert.match(readFileSync('src/renderer/src/styles/info.css', 'utf8'), /\.peer-row\.selected \{ background: var\(--card-pressed\) \}/)
})
test('G65-57 pickStep walks the drawn order and stops at its ends', async () => {
  const { pickStep } = await import('../../src/renderer/src/boxes/contacts-box')
  assert.equal(pickStep(['a', 'b', 'c'], null, 1), 'a')
  assert.equal(pickStep(['a', 'b', 'c'], 'a', 1), 'b')
  assert.equal(pickStep(['a', 'b', 'c'], 'c', 1), 'c')
  assert.equal(pickStep(['a', 'b', 'c'], 'a', -1), null, 'up from the first: back to the field')
  assert.equal(pickStep(['a', 'b'], 'gone', 1), 'a')
  assert.equal(pickStep([], null, 1), null)
})
