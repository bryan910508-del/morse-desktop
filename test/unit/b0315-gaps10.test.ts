import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as keys from '../../src/renderer/src/ui/search-keys'

// P2 gaps-10 (reports/desktop/2026-12-05-p2-gaps-10.md, «정함(권장)») @42f8a36d4:
// ★1 Esc in a box's search with words typed empties the search, and only then closes the box (PeerListBox, peer_list_box.cpp:239-242).
// ★2 picking a row empties the search, Shift keeps it (peer_list_box.cpp:363-377).
// ★3 a contact added by Morse ID opens its chat at once (AddContactBox, add_contact_box.cpp:482-490).
const mod = keys as unknown as Record<string, unknown>

test('G10-1 Esc empties a search with words; a pick empties it unless Shift', () => {
  const clears = mod.clearsSearch as ((key: string, value: string) => boolean) | undefined
  const pick = mod.pickClearsSearch as ((picking: boolean, shift: boolean) => boolean) | undefined
  assert.equal(typeof clears, 'function', 'ui/search-keys.ts clearsSearch'); assert.equal(typeof pick, 'function')
  assert.equal(clears!('Escape', '김'), true); assert.equal(clears!('Escape', ''), false, 'empty: Esc closes the box'); assert.equal(clears!('Enter', 'a'), false)
  assert.equal(pick!(true, false), true); assert.equal(pick!(true, true), false, 'Shift keeps it'); assert.equal(pick!(false, false), false, 'taking one off keeps it')
})

test('G10-2 the four box searches take Esc; the pickers empty the search on a pick', () => {
  // (-46 adds Enter after it in the people picker and the forward box, so the handler may go on.)
  // (P2 gaps-65 · -67: ↑↓ and Enter choose a row in three of them, so the handler may begin with those and mark no row after it.)
  const esc = /onKeyDown=\{event => \{(?:[^\n]*\n){0,6}?\s*if \(clearsSearch\(event\.key, query\)\) \{ event\.preventDefault\(\); event\.stopPropagation\(\); setQuery\(''\)(?:; setPicked\(null\); return)? \}/
  for (const file of ['contacts-box.tsx', 'peer-picker.tsx', 'share-box.tsx', 'channel-forward-box.tsx']) assert.match(readFileSync(`src/renderer/src/boxes/${file}`, 'utf8'), esc, file)
  assert.match(readFileSync('src/renderer/src/boxes/peer-picker.tsx', 'utf8'), /onClick=\{event => \{ if \(pickClearsSearch\(!checked, event\.shiftKey\)\) setQuery\(''\); onToggle\(contact\.uid\) \}\}/)
  for (const file of ['share-box.tsx', 'channel-forward-box.tsx']) {
    const source = readFileSync(`src/renderer/src/boxes/${file}`, 'utf8')
    assert.match(source, /const toggle = \(chatId: string, keep = false\): void => \{ if \(pickClearsSearch\(!selected\.includes\(chatId\), keep\)\) setQuery\(''\);/, file)
  }
  // (-47 #15: the forward box's rows go through choose — one press opens, several by «채팅 선택»; the channel box keeps toggle.)
  assert.match(readFileSync('src/renderer/src/boxes/channel-forward-box.tsx', 'utf8'), /onClick=\{event => toggle\(target\.chatId, event\.shiftKey\)\}/)
})

test('G10-3 a contact added by Morse ID opens its chat', () => {
  const box = readFileSync('src/renderer/src/boxes/contacts-box.tsx', 'utf8')
  assert.match(box, /const uid = search\?\.result\?\.uid\n\s*try \{ await trackWrite\(window\.morse\.addContact\(accountUid, requestId\)\) \} catch \(reason\) \{ setError\(errorText\(reason, tr\('연락처에 추가하지 못했습니다\.'\)\)\); return \}\n\s*if \(uid\) await message\(uid\)/)
})
