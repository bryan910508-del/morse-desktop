import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// P2 gaps-11 #3 (review 12-05 21:5x ①, «정함 — tdesktop 같음 · 서버 0») @42f8a36d4: the one who made a poll ends it from the
// message menu, after asking (history_view_context_menu.cpp:2405-2419 «Stop Poll» → confirm box → polls().close; canStopPoll =
// canBeEdited && isRegular, history_item.cpp:3407-3443 — one's own, not a forwarded copy, no time limit). The server's
// closeMorseMessagePoll takes only the author (NOT_POLL_AUTHOR) and closing twice changes nothing (iOS firebase/functions
// morse-release-authority.js:811-823). Wording as iOS's chat.poll.stop / stopQuiz / stopConfirm / stopQuizConfirm / errorAuthor.
test('G11F-1 main closes a poll of this account\'s own, in the open chat, through the server\'s author-only command', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /async closePoll\(chatId: string, messageId: string, version: string\): Promise<void> \{/)
  assert.match(session, /const found = this\.contextMessage\(chatId, messageId, version\), poll = found\?\.message\.poll/)
  assert.match(session, /if \(this\.locked \|\| !found \|\| !poll \|\| poll\.closed \|\| found\.message\.senderId !== this\.profile\.uid \|\| forwardedCopy\(found\.message\)\) throw new Error\(tr\('투표를 닫을 수 없습니다\.'\)\)/)
  assert.match(session, /await closeMessagePoll\(this\.credentials, this\.profile\.uid, chatId, messageId, AbortSignal\.any\(\[this\.credentials\.signal, AbortSignal\.timeout\(30000\)\]\)\)/)
  const main = readFileSync('src/main/index.ts', 'utf8')
  assert.match(main, /handle\('close-poll', \(uid, chatId, messageId, version\) => \{\n\s*if \(screenLocked\) throw new Error\(tr\('화면 잠금을 해제해 주세요\.'\)\)\n\s*if \(typeof version !== 'string' \|\| !\/\^\\d\{1,12\}:\\d\{1,9\}\$\/\.test\(version\)\) throw new Error\(tr\('최신 메시지를 다시 선택해 주세요\.'\)\)/)
  assert.match(readFileSync('src/preload/index.ts', 'utf8'), /closePoll: \(uid, chatId, messageId, version\) => ipcRenderer\.invoke\('morse:close-poll', uid, chatId, messageId, version\)/)
  assert.match(readFileSync('src/shared/model.ts', 'utf8'), /closePoll\(accountUid: string, chatId: string, messageId: string, version: string\): Promise<void>/)
  assert.match(readFileSync('src/main/network/attachment-api.ts', 'utf8'), /NOT_POLL_AUTHOR: tr\('투표를 만든 사람만 종료할 수 있어요\.'\)/)
})

test('G11F-2 the menu offers «투표 종료» (a quiz «퀴즈 종료») on one\'s own open poll, asks first, and says why it failed', () => {
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(widget, /message\.poll && own && !message\.poll\.closed && !message\.alone && message\.serverConfirmed && message\.version && !forwardedCopy\(message\)\n\s*\? \{ label: message\.poll\.quiz \? tr\('퀴즈 종료'\) : tr\('투표 종료'\)/)
  assert.match(widget, /if \(!await confirmBox\(\{ text: quiz \? tr\('지금 퀴즈를 종료하면 더는 아무도 답할 수 없어요\. 되돌릴 수 없어요\.'\) : tr\('지금 투표를 종료하면 더는 아무도 투표할 수 없어요\. 되돌릴 수 없어요\.'\)/)
  assert.match(widget, /await window\.morse\.closePoll\(accountUid, chatId, message\.id, message\.version\)/)
  assert.match(widget, /controller\.toast\(errorText\(reason, tr\('투표를 종료하지 못했어요\.'\)\), 'error'\)/)
  for (const file of ['en', 'ru', 'ja']) {
    const table = JSON.parse(readFileSync(`src/shared/i18n/${file}.json`, 'utf8')) as Record<string, string>
    for (const key of ['투표 종료', '퀴즈 종료', '지금 투표를 종료하면 더는 아무도 투표할 수 없어요. 되돌릴 수 없어요.', '지금 퀴즈를 종료하면 더는 아무도 답할 수 없어요. 되돌릴 수 없어요.', '투표를 종료하지 못했어요.', '투표를 만든 사람만 종료할 수 있어요.'])
      assert.ok(table[key], `${file}: ${key}`)
  }
})
