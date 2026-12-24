import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'

// P2 gaps-86 C4/C5: deleting a contact asked in two ways — the contacts list «…대화 기록은 유지됩니다.», the profile a longer text
// that said the name and note stay «on this device», while they live in contactNames on every device (contact-names-sync.ts
// :6-8). tdesktop asks one question (lng_sure_delete_contact, window_peer_menu.cpp:2218 · edit_contact_box.cpp:754), iOS one
// (contact.deleteFormat). Now the profile asks the list's question.
test('G86-C4 deleting a contact asks one question wherever it starts', () => {
  const question = /tr\('\{0\}님을 연락처에서 삭제할까요\? 대화 기록은 유지됩니다\.', \[/
  assert.match(readFileSync('src/renderer/src/boxes/contacts-box.tsx', 'utf8'), question)
  const info = readFileSync('src/renderer/src/info/info-panel.tsx', 'utf8')
  assert.match(info, /text: tr\('\{0\}님을 연락처에서 삭제할까요\? 대화 기록은 유지됩니다\.', \[target\.displayName\]\)/)
  assert.doesNotMatch(info, /이 기기의 이름·메모는 유지됩니다/)
})
