import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// P2 gaps-22 #10 (reports/desktop/2026-12-06-p2-gaps-22.md · plan reports/desktop/2026-12-06-plan-downloads-links-names.md ③)
// @42f8a36d4: the «대화 기록 삭제» · «대화 삭제» · «그룹에서 나가기» boxes did not say whose chat. tdesktop's box asks with the
// name — «…delete all message history with {contact}?», «…delete all messages in "{group}"?», «…delete all message history
// and leave «{group}»?» (boxes/delete_messages_box.cpp:115-150; lang.strings:2556-2559).
const words = ['en', 'ru', 'ja'].map(locale => [locale, JSON.parse(readFileSync(`src/shared/i18n/${locale}.json`, 'utf8'))] as const)

test('G22F-1 the clear-history box asks with the person\'s or the group\'s name', () => {
  const box = readFileSync('src/renderer/src/dialogs/clear-history-box.tsx', 'utf8')
  assert.match(box, /const question = dialog\.kind === 'group' \? tr\('«\{0\}»의 메시지를 모두 지울까요\?', \[dialog\.title\]\) : tr\('\{0\}님과의 대화 기록을 모두 지울까요\?', \[dialog\.title\]\)/)
  assert.match(box, /<p className="box-text"><strong>\{question\}<\/strong><\/p>/)
})

test('G22F-2 the 1:1 delete box and the group leave choice name the chat', () => {
  const box = readFileSync('src/renderer/src/dialogs/chat-delete-box.tsx', 'utf8'), list = readFileSync('src/renderer/src/dialogs/dialogs-widget.tsx', 'utf8')
  const info = readFileSync('src/renderer/src/info/info-panel.tsx', 'utf8')
  assert.match(box, /\{question && <p className="box-text"><strong>\{question\}<\/strong><\/p>\}/)
  assert.match(box, /export function showGroupLeaveChoice\(name: string, onChoose: \(forEveryone: boolean\) => void\): void \{/)
  assert.match(box, /question=\{tr\('«\{0\}» 그룹에서 나갈까요\?', \[name\]\)\}/)
  assert.match(list, /<DirectDeleteBox accountUid=\{accountUid\} close=\{close\} name=\{dialog\.title\} onChoose=/)
  assert.match(readFileSync('src/renderer/src/dialogs/chat-delete-box.tsx', 'utf8'), /<ChatDeleteBox close=\{close\} question=\{tr\('\{0\}님과의 대화를 삭제할까요\?', \[name\]\)\} onChoose=/)
  assert.match(list, /showGroupLeaveChoice\(dialog\.title, forEveryone =>/)
  assert.match(info, /showGroupLeaveChoice\(dialog\.title, forEveryone =>/)
})

test('G22F-3 the four questions in en · ru · ja', () => {
  for (const [locale, table] of words) for (const key of ['«{0}»의 메시지를 모두 지울까요?', '{0}님과의 대화 기록을 모두 지울까요?', '{0}님과의 대화를 삭제할까요?', '«{0}» 그룹에서 나갈까요?']) {
    assert.ok(typeof table[key] === 'string' && table[key].includes('{0}'), `${locale} ${key}`)
  }
})
