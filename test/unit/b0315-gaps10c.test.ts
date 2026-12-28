import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// P2 gaps-10 next three (reports/desktop/2026-12-05-p2-gaps-10.md #12 · #20 · #4, «정함(권장)») @42f8a36d4:
// #12 adding people to a group asks first, naming them and the group (add_participants_box.cpp:978-1014; the «show earlier
//     messages» check is the server's and stays out).
// #20 a group in the forward box says how many are in it (peer_list_box.cpp:717-745).
// #4 Enter in a box's search picks the first row shown (peer_list_box.cpp:230-238 · :2540-2555).
test('G10C-1 adding people asks first', () => {
  const boxes = readFileSync('src/renderer/src/boxes/group-boxes.tsx', 'utf8')
  assert.match(boxes, /if \(!await confirmBox\(\{ title: tr\('멤버 추가'\), text: addMembersQuestion\(/)
  assert.match(boxes, /confirm: tr\('추가'\) \}\)\) return/)
  for (const file of ['en', 'ru', 'ja']) {
    const table = JSON.parse(readFileSync(`src/shared/i18n/${file}.json`, 'utf8')) as Record<string, unknown>
    for (const key of ['{0}님을 «{1}» 그룹에 추가할까요?', '{0}명을 «{1}» 그룹에 추가할까요?']) assert.ok(table[key], `${file}: ${key}`)
  }
})

test('G10C-2 a group in the forward box shows its member count', () => {
  assert.match(readFileSync('src/shared/forward.ts', 'utf8'), /memberCount\?: number/)
  assert.match(readFileSync('src/main/accounts/session.ts', 'utf8'), /\.\.\.\(dialog\.kind === 'group' \? \{ memberCount: new Set\(dialog\.participantUids\)\.size \} : \{\}\)/)
  assert.match(readFileSync('src/renderer/src/boxes/share-box.tsx', 'utf8'), /target\.kind === 'group' \? target\.memberCount \? tr\('멤버 \{0\}명', \[target\.memberCount\]\) : tr\('그룹', \[\], 'kind'\)/)
})

test('G10C-3 Enter in a box\'s search picks its first row', () => {
  const picker = readFileSync('src/renderer/src/boxes/peer-picker.tsx', 'utf8')
  assert.match(picker, /else if \(event\.key === 'Enter' && rows\[0\] && !composingKey\(event\.nativeEvent\)\) \{ event\.preventDefault\(\); const first = rows\[0\]/)
  const share = readFileSync('src/renderer/src/boxes/share-box.tsx', 'utf8')
  // (-47 #15: Enter is a press on the first row — it opens that chat, or picks it while choosing several.)
  // (P2 gaps-67 F1: Enter takes the row chosen with ↑↓, else — searching — the first drawn, through peerSearchKey.)
  assert.match(share, /else if \(event\.key === 'Enter' && others\[0\] && !composingKey\(event\.nativeEvent\)\) \{ event\.preventDefault\(\); choose\(others\[0\]\.chatId, event\) \}|else if \(action\?\.kind === 'choose'\) \{ event\.preventDefault\(\); if \(!busy\) pickKey\(action\.key, event\) \}/)
})
