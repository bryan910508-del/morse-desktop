import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as initials from '../../src/shared/contact-initial'

// P2 gaps-10 #6 · #15 (review 12-05 19:1x, decided) @42f8a36d4:
// #6 contacts by name get initial sections (ContactsBoxController, peer_list_controllers.cpp:766-771 · :781-792 · :107) —
//    better than Telegram for Korean: tdesktop takes the first letter, so Korean names get a section per syllable («김 · 이 ·
//    박 …»); here the initial consonant (ㄱ ㄴ ㄷ …), double consonants to their base, Latin A–Z upper, the rest «#», in the
//    list's own order.
// #15 the forward box: one press opens that chat with the forward in its field (not sent), several are chosen by
//    «채팅 선택» from the right button (window_peer_menu.cpp:3266-3307 · :3532-3578).
const mod = initials as unknown as Record<string, unknown>

test('G10D-1 the initial: Korean by its first consonant, doubles to their base, Latin upper, the rest #', () => {
  const initial = mod.contactInitial as ((name: string) => string) | undefined
  assert.equal(typeof initial, 'function', 'shared/contact-initial.ts contactInitial')
  const cases: Array<[string, string]> = [['김영희', 'ㄱ'], ['꽃님', 'ㄱ'], ['또치', 'ㄷ'], ['빵', 'ㅂ'], ['쌀', 'ㅅ'], ['짱구', 'ㅈ'], ['하늘', 'ㅎ'],
    ['ㅋㅋ', 'ㅋ'], ['ㄲ', 'ㄱ'], ['alice', 'A'], ['Émile', 'E'], ['  bob', 'B'], ['7up', '#'], ['😀smile', '#'], ['', '#'], ['ㅏ', '#'], ['Иван', '#']]
  for (const [name, expected] of cases) assert.equal(initial!(name), expected, name)
})

test('G10D-2 sections follow the list\'s own order', () => {
  const sections = mod.initialSections as (<T>(items: readonly T[], nameOf: (item: T) => string) => { initial: string; items: T[] }[]) | undefined
  assert.equal(typeof sections, 'function', 'shared/contact-initial.ts initialSections')
  const list = ['김', '꽃', '나', 'Alice', 'adam', '1st']
  assert.deepEqual(sections!(list, name => name).map(s => [s.initial, s.items.length]), [['ㄱ', 2], ['ㄴ', 1], ['A', 2], ['#', 1]])
  const box = readFileSync('src/renderer/src/boxes/contacts-box.tsx', 'utf8')
  assert.match(box, /\{!byPresence && !query \? initialSections\(others, item => item\.displayName\)\.map\(section => <Fragment key=\{section\.initial\}><div className="section-label contacts-initial">\{section\.initial\}<\/div>\{section\.items\.map\(row\)\}<\/Fragment>\) : others\.map\(row\)\}/)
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
