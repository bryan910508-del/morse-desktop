import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { visibleReadEnabled } from '../../src/renderer/src/history/visible-read'
import en from '../../src/shared/i18n/en.json'
import ru from '../../src/shared/i18n/ru.json'

// Review 23:4x (reports/desktop/2026-11-18-plan-chat-entry-failure.md (가), self-review 19 F1, contract B610 R3's chat part):
// a chat's unread entry whose read around failed for a reason other than the network (a refusal, an index, the data, an
// order check) threw; the window settled at the bottom of the page it had with no divider and nothing held, so the bottom
// read (B104) read the unread above it, never shown — and said nothing. A notice's message (a reaction to this account's
// message) that failed the same way did the same. tdesktop does not draw or read a history whose first load failed for good
// (history_widget.cpp:4773 messagesFailed → :4800-4802 closeCurrent; a passing error never reaches it, mtproto resends it,
// mtp_instance.cpp:1582-1633). Morse shows the end, reads nothing and says so (contract R3, as the inquiry room's 'failed'
// hold): now the answer 'failed', the end held as the 15 s tail is (B617), the notice once, let go by the person's own input.
const session = readFileSync('src/main/accounts/session.ts', 'utf8')
const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
const unread = session.slice(session.indexOf('  async jumpUnread(chatId: string)'), session.indexOf('  async jumpMessage('))
const message = session.slice(session.indexOf('  async jumpMessage(chatId: string, messageId: string)'), session.indexOf('  jumpReply(chatId: string'))
const jumpUnread = widget.slice(widget.indexOf('  const jumpUnread = (): void => {'), widget.indexOf('  const jumpEntryMessage = (messageId: string): void => {'))
const entry = widget.slice(widget.indexOf('  const jumpEntryMessage = (messageId: string): void => {'), widget.indexOf('  const goToEntryMessage = (): void => {'))
const open = widget.slice(widget.indexOf('  const goToEntryMessage = (): void => {'), widget.indexOf('  // The chat was open already when the notice was pressed'))
const notice = '안 읽은 메시지를 불러오지 못했습니다.'

test('main: a failure that is not the network is an answer — the unread entry and a notice\'s message', () => {
  assert.match(unread, /async jumpUnread\(chatId: string\): Promise<HistorySnapshot \| null \| 'wait' \| 'failed'>/)
  assert.match(unread, /entryNetworkFailure\(error\)\) \{ done\('wait'\);/, 'the network still waits (#5-D)')
  assert.match(unread, /if \(this\.selected === history\) \{ done\('failed'\); return 'failed' \}\n\s+throw error/, 'a room left still throws')
  assert.match(message, /async jumpMessage\(chatId: string, messageId: string\): Promise<HistorySnapshot \| 'missing' \| 'failed'>/)
  // Review 00:1x (iOS cross-check D1): the read of the message refused is «not found» now (entry-missing-refused-wait.test.ts);
  // the read around a message found still answers 'failed'.
  assert.equal(message.match(/entryNetworkFailure\(error\)\) throw this\.entryWait\.arm\(history, messageId\)\n\s+(?:\/\/[^\n]*\n\s+)*(?:if \(error instanceof JumpFailure && error\.code === 'missing'\) return 'missing'\n\s+)?if \(this\.selected === history\) return 'failed'/g)?.length, 1,
    'the read around it')
  const model = readFileSync('src/shared/model.ts', 'utf8')
  assert.match(model, /jumpUnread\(accountUid: string, chatId: string\): Promise<HistorySnapshot \| null \| 'wait' \| 'failed'>/)
  assert.match(model, /jumpMessage\(accountUid: string, chatId: string, messageId: string\): Promise<HistorySnapshot \| 'missing' \| 'failed'>/)
})

test('window: a failed entry stands at the end, holds its reading and says so once', () => {
  assert.match(widget, /const waitEntry = \(next: \{ accountUid: string; chatId: string; kind\?: 'unread' \| 'failed' \| 'message' \} \| null\): void => \{ entryWaiting\.current = next; setUnreadTailHeld\(next\?\.kind === 'unread' \|\| next\?\.kind === 'failed' \|\| next\?\.kind === 'message'\) \}/)
  assert.match(widget, /const holdFailed = \(epoch: number, kind: 'unread' \| 'message', text: string\): void => \{\n\s+if \(epoch !== entryEpoch\.current \|\| entryJump\.current !== kind\) return\n\s+entryJump\.current = null; firstUnread\.current = null; revisions\.current\.history = -1\n\s+waitEntry\(\{ accountUid, chatId, kind: 'failed' \}\)\n\s+controller\.toast\(text, 'error'\)/)
  assert.match(jumpUnread, /if \(next === 'failed'\) \{ holdFailed\(epoch, 'unread', tr\('안 읽은 메시지를 불러오지 못했습니다\.'\)\); return \}/)
  assert.match(entry, /if \(next === 'failed'\) \{ holdFailed\(epoch, 'message', tr\('메시지로 이동하지 못했습니다\.'\)\); return \}/)
  // Held, the window reads nothing (B617's switch); the person's own input lets it go (release → waitEntry(null)).
  assert.equal(visibleReadEnabled({ historyReady: true, connection: 'ready', layers: 0, selecting: false, secret: false, unreadTailHeld: true }), false)
  assert.match(widget, /if \(waiting\) \{ waitEntry\(null\); void window\.morse\.dropEntryWait\(waiting\.accountUid, waiting\.chatId\)/)
  assert.equal((en as Record<string, string>)[notice], 'Couldn\'t load the unread messages.')
  assert.ok((ru as Record<string, string>)[notice])
})

test('window: in a room already open a failed message keeps the screen, with the notice only', () => {
  assert.match(open, /if \(next === 'failed'\) \{ controller\.toast\(tr\('메시지로 이동하지 못했습니다\.'\), 'error'\); return \}/)
  assert.ok(!/'failed'[^\n]*(holdFailed|waitEntry)/.test(open), 'nothing held')
})
