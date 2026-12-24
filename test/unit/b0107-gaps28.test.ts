import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'

// P2 gaps-28 ★ (afternoon queue «저녁 덧» §Desktop ⑤; tdesktop 42f8a36d4, cited only):
// G28-1 the delete box says whom «모두에게 삭제» reaches by the kind of room — a 1:1 (or secret) chat names the other person,
//       a group says every member (T/boxes/delete_messages_box.cpp:352-358); Morse chose the words by «all mine?», so a
//       group said «상대방 화면에서도» while it deletes for every member.
// G28-2 the group's creator is not offered «그룹 신고» (T/window/window_peer_menu.cpp:1100-1106), as Morse's channel info
//       already hides it from its owner; «그룹 나가기» stays.

test('G28-1 the delete box words follow the room: the other person by name in a 1:1, every member in a group', () => {
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(widget, /const oneToOne = dialogRef\.current\?\.kind === 'direct' \|\| dialogRef\.current\?\.kind === 'secret'/)
  assert.match(widget, /chooseDeletion\(messages\.length, forEveryone, oneToOne, forMe, oneToOne \? dialogRef\.current\?\.title : undefined\)/)
  assert.match(widget, /detail: direct \? \(name \? tr\('\{0\} 화면에서도 삭제돼요', \[name\]\) : tr\('상대방 화면에서도 삭제돼요'\)\) : tr\('모든 참여자의 화면에서 삭제돼요'\)/)
  for (const lang of ['en', 'ru']) assert.ok(JSON.parse(readFileSync(`src/shared/i18n/${lang}.json`, 'utf8'))['{0} 화면에서도 삭제돼요'], lang)
})

test('G28-2 the group\'s owner has no «그룹 신고»; «그룹 나가기» stays', () => {
  const panel = readFileSync('src/renderer/src/info/info-panel.tsx', 'utf8')
  assert.match(panel, /plain && self && !owner && \{ label: tr\('그룹 신고'\)/)
  assert.match(panel, /plain && self && \{ label: tr\('그룹 나가기'\)/)
})
