import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// P2 gaps-18 ★4 (reports/desktop/2026-12-06-p2-gaps-18.md) @42f8a36d4: the group's creator can delete it for everyone from the group's own
// profile, not only from the chat list (edit_peer_info_box.cpp:1834-1841 canDeleteChannel → «그룹 삭제»). Morse's list row asks the creator
// «그룹 나가기» or «모두에게 삭제» (dialogs-widget.tsx, server: the creator only), but the info panel's «그룹 나가기» only left.
test('G18C-1 the info panel\'s «그룹 나가기» asks the creator the list\'s choice', () => {
  const panel = readFileSync('src/renderer/src/info/info-panel.tsx', 'utf8')
  assert.match(panel, /import \{ groupLeaveText, runChatDelete, showGroupLeaveChoice \} from '\.\.\/dialogs\/chat-delete-box'/)
  const leave = panel.slice(panel.indexOf('const leave = async'), panel.indexOf('const removeMember = async'))
  assert.match(leave, /if \(dialog\.createdBy === accountUid\) \{ showGroupLeaveChoice\(dialog\.title, forEveryone => \{ void \(forEveryone \? runChatDelete\(accountUid, dialog, true\) : leaveGroup\(\)\) \}\); return \}/)
})

test('G18C-2 the list and the panel use one choice box and one delete', () => {
  const list = readFileSync('src/renderer/src/dialogs/dialogs-widget.tsx', 'utf8')
  assert.match(list, /import \{ DirectDeleteBox, groupLeaveText, runChatDelete, showGroupLeaveChoice \} from '\.\/chat-delete-box'/)
  assert.doesNotMatch(list, /function (Chat|Direct)DeleteBox/)
  assert.match(list, /if \(dialog\.createdBy === accountUid\) \{\n\s+showGroupLeaveChoice\(dialog\.title, forEveryone => \{ void \(forEveryone \? runDelete\(dialog, true\) : leaveGroupRoom\(dialog\)\) \}\)/)
  const box = readFileSync('src/renderer/src/dialogs/chat-delete-box.tsx', 'utf8')
  assert.match(box, /export function ChatDeleteBox/)
  assert.match(box, /export async function runChatDelete\(accountUid: string, dialog: DialogSummary, forEveryone: boolean\)/)
})
