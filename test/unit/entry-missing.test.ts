import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// Review 23:1x (contract inquiry-read-entry-1217 R15): a room opened by a message (on Desktop, a notice of a reaction to this
// account's message: reaction-notifications.ts → openNotificationChat with its messageId) whose message the server no longer
// has said «메시지를 찾을 수 없습니다.» and opened at the bottom of the page it had, with no divider. Nothing held reading
// there (waitEntry with no kind), so the bottom read (B104) read the room to its newest — the unread above it, never shown,
// went read. Telegram's room after MessageNotFound is an ordinary entry (B597 contract): its first unread under the divider,
// B610 «덧 6»'s tail held as for any entry. The message's absence is an answer now ('missing', as jumpUnread answers 'wait'),
// not an error: the room says so and enters as it would with no message. A jump inside a room already open (a search, a
// reply, a pin, the notice of a room on screen) still keeps the screen as it is (B597).
const session = readFileSync('src/main/accounts/session.ts', 'utf8')
const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
const body = session.slice(session.indexOf('  async jumpMessage(chatId: string, messageId: string)'), session.indexOf('  jumpReply(chatId: string'))
const entry = widget.slice(widget.indexOf('  const jumpEntryMessage = (messageId: string): void => {'), widget.indexOf('  const goToEntryMessage = (): void => {'))
const open = widget.slice(widget.indexOf('  const goToEntryMessage = (): void => {'), widget.indexOf('  // The chat was open already when the notice was pressed'))

test('R15 main: a message the server does not have is an answer, not an error — not found, or gone around it', () => {
  // Review 23:4x: 'failed' too, for a failure that is not the network (chat-entry-failure.test.ts).
  assert.match(body, /async jumpMessage\(chatId: string, messageId: string\): Promise<HistorySnapshot \| 'missing' \| 'failed'>/)
  assert.match(body, /if \(!target\) return 'missing'/, 'no such message')
  assert.match(body, /if \(error instanceof JumpFailure && error\.code === 'missing'\) return 'missing'/, 'the jump found it gone (B597)')
  assert.equal(body.match(/entryNetworkFailure\(error\)\) throw this\.entryWait\.arm\(history, messageId\)/g)?.length, 2, 'the network still waits (B598 gap 2)')
  assert.match(readFileSync('src/shared/model.ts', 'utf8'), /jumpMessage\(accountUid: string, chatId: string, messageId: string\): Promise<HistorySnapshot \| 'missing' \| 'failed'>/)
})

test('R15 window: a room opened by a missing message says so and enters as an ordinary unread entry', () => {
  // The message: «not found», then the room's own entry (its first unread, the divider, the page around it) — firstUnread
  // undefined sends the next history to that decision; nothing waits for the message and reading is not let go at the end.
  assert.match(entry, /if \(next === 'missing'\) \{\n\s+controller\.toast\(tr\('메시지를 찾을 수 없습니다\.'\), 'error'\)\n\s+enterUnread\(\)\n\s+return\n\s+\}/)
  assert.match(widget, /const enterUnread = \(\): void => \{\n\s+if \(epoch !== entryEpoch\.current \|\| entryJump\.current !== 'message'\) return\n\s+entryJump\.current = null; firstUnread\.current = undefined; revisions\.current\.history = -1/)
  assert.ok(!/next === 'missing'[^\n]*waitEntry/.test(entry), 'nothing waits for a message that is not there')
  // The ordinary entry is the branch a room with no notice takes.
  assert.match(widget, /\} else if \(firstUnread\.current === undefined\) \{\n\s+const owner = dialogRef\.current\n\s+const entry = unreadEntry\(next/)
})

test('R15 · B597: in a room already open the missing message keeps the screen, with the notice only', () => {
  assert.match(open, /if \(next === 'missing'\) \{ controller\.toast\(tr\('메시지를 찾을 수 없습니다\.'\), 'error'\); return \}/)
  assert.ok(!/'missing'[^\n]*(openAt|enterUnread|waitEntry)/.test(open), 'the screen stays as it is')
})
