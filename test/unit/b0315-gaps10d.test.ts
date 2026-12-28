import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// P2 gaps-10 #6 · #15 (review 12-05 19:1x, decided) @42f8a36d4:
// #6 contacts by name had initial sections (ㄱ ㄴ ㄷ …, A–Z, «#»); the user took them out (#1015, 12-26 10:54).
// #15 the forward box: one press opens that chat with the forward in its field (not sent), several are chosen by
//    «채팅 선택» from the right button (window_peer_menu.cpp:3266-3307 · :3532-3578).
test('G10D-1 · #1015 the contacts by name stand with no letters between them, in the list\'s own order', () => {
  const box = readFileSync('src/renderer/src/boxes/contacts-box.tsx', 'utf8')
  assert.match(box, /const ordered = \[\.\.\.\(selfShown \? \[accountUid\] : \[\]\), \.\.\.\[\.\.\.favorites, \.\.\.others\]\.map\(item => item\.uid\)\]/); assert.match(box, /\n\s*\{others\.map\(row\)\}\n/)
  for (const gone of ['initialSections', 'contacts-initial']) assert.ok(!box.includes(gone), gone)
  assert.match(box, /<div className="section-label">\{tr\('즐겨찾기'\)\}<\/div>\{favorites\.map\(row\)\}<div className="section-label">\{tr\('모든 연락처'\)\}<\/div>/)
})

test('G10D-3 the forward box: one press goes to that chat; «채팅 선택» chooses several', () => {
  const box = readFileSync('src/renderer/src/boxes/share-box.tsx', 'utf8')
  assert.match(box, /const \[picking, setPicking\] = useState\(inquiry\)/)
  assert.match(box, /function choose\(chatId: string, event: \{ shiftKey: boolean; ctrlKey: boolean; metaKey: boolean \}\): void \{/)
  assert.match(box, /if \(picking \|\| event\.shiftKey \|\| event\.ctrlKey \|\| event\.metaKey\) \{ setPicking\(true\); toggle\(chatId, event\.shiftKey\); return \}/)
  assert.match(box, /setSelected\(\[chatId\]\); setSelectedRooms\(\[\]\); setChosenOne\(true\)/)
  assert.match(box, /if \(!chosenOne \|\| selected\.length !== 1 \|\| selectedRooms\.length\) return\n\s*setChosenOne\(false\); void submit\(\)/)
  assert.match(box, /\{ label: tr\('채팅 선택'\), icon: <CheckSquare size=\{18\} \/>, onSelect: \(\) => \{ setPicking\(true\); if \(!selected\.includes\(chatId\)\) toggle\(chatId, true\) \} \}/)
  assert.match(box, /\{picking && <RoundCheck checked=\{checked\} \/>\}/)
})
