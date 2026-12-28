// Carried from the line after March (tests of a6f09da4a).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// 2 (review 21:3x next line): a notification of the chat already on screen (the window behind) left it where it was — read up
// the history, the new message stayed out of sight. tdesktop, showing the same chat at its unread, goes to the first unread when it
// is below what is seen and to the end otherwise (history_widget.cpp:3184-3204 insideJumpToEndInsteadOfToUnread · :3229-3237).
test('G36B-3 a notification of the chat on screen goes to its first unread below what is seen, else to its end', () => {
  const ui = readFileSync('src/renderer/src/app/ui.ts', 'utf8')
  assert.match(ui, /openChatFromNotification\(chatId: string\): void \{\s*if \(state\.section === 'chats' && state\.chatId === chatId && state\.inquiry === null\) \{ controller\.uncover\(\); set\(\{ mainMenu: false, notificationJump: state\.notificationJump \+ 1, composerFocus: state\.composerFocus \+ 1 \}\); return \}\s*controller\.openChat\(chatId\)/)
  assert.match(readFileSync('src/renderer/src/main.tsx', 'utf8'), /else controller\.openChatFromNotification\(target\.chatId\)/)
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(widget, /const notificationJump = useUi\(state => state\.notificationJump\)/)
  assert.match(widget, /const unread = entries\.findIndex\(entry => entry\.kind === 'message' && unreadCandidate\(entry\.message, owner\?\.readPositions\[accountUid\], accountUid, owner\?\.postReadMark\)\)/)
  assert.match(widget, /if \(unread >= 0 && top !== undefined && top > element\.scrollTop \+ element\.clientHeight\) \{ bottom\.current = false; virtual\.scrollToIndex\(unread, \{ align: 'start' \}\) \}\s*else void jumpLatest\(\)/)
})
