import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// backlog #301 (review 12-20 14:1x; on the March line 6a9b720e, reports/server/2026-12-14-group-clear-history-perm.md): the server
// refuses a group member's «모두에게» (clearMorseChatHistory, group creator only) and iOS · Android show it to the creator only.
const read = (path: string) => readFileSync(path, 'utf8')
const tables = ['en', 'ru', 'ja'].map(code => JSON.parse(read(`src/shared/i18n/${code}.json`)) as Record<string, string>)

test('#301 «대화 기록 삭제» offers «모두에게 삭제» in a group to its creator only (tdesktop canRevokeFullHistory, delete_messages_box.cpp:348-349)', () => {
  const box = read('src/renderer/src/dialogs/clear-history-box.tsx')
  assert.match(box, /const forEveryone = dialog\.kind !== 'group' \|\| dialog\.createdBy === accountUid/)
  assert.match(box, /forEveryone && \{ label: tr\('모두에게 삭제'\)/)
})

test('#301 a group member who may clear only their own copy is told only of that copy', () => {
  const box = read('src/renderer/src/dialogs/clear-history-box.tsx')
  assert.match(box, /<ClearWords accountUid=\{accountUid\} direct=\{dialog\.kind === 'direct'\} forEveryone=\{forEveryone\} \/>/)
  assert.match(box, /if \(!forEveryone\) return <>\{tr\('내 모든 기기에서 이 대화의 기록이 지워지고, 대화는 목록에 남아요\. 되돌릴 수 없어요\.'\)\}<\/>/)
})

test('#301 the words of that text are in en, ru and ja', () => {
  for (const table of tables) assert.equal(typeof table['내 모든 기기에서 이 대화의 기록이 지워지고, 대화는 목록에 남아요. 되돌릴 수 없어요.'], 'string')
})
