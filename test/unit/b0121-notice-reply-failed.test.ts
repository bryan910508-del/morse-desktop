import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import en from '../../src/shared/i18n/en.json'
import ru from '../../src/shared/i18n/ru.json'

// Review 11-30 18:0x ④ (Android C2 shape, 1-21): a reply written in a notification goes to that notification's own account
// — each session builds its own host (index.ts notifications per uid, session.ts noticeReplies) — but where it could not be
// sent it went nowhere and said nothing: the notification was taken away first, then a refused queue (this account's line
// not ready, the chat no longer writable, the app locked, the room not read) ended in `.catch(() => {})`, and a stale
// notification returned before sending. tdesktop's Manager::notificationReplied (window/notifications_manager.cpp
// :1417-1458) always hands the words to api().sendMessage, so they stand in the chat, sent or failed. Morse cannot always
// queue them, so it says so: a notification «답장을 보내지 못했어요» that opens the chat (or the inquiry room).
const failed = '답장을 보내지 못했어요. 대화에서 다시 보내 주세요.'

test('④-a a chat notification whose reply is not taken says so, and opens the chat', () => {
  const notices = readFileSync('src/main/messaging/notifications.ts', 'utf8')
  assert.match(notices, /reply\?\(chatId: string, message: \{ id: string; position: MessagePosition; categoryId\?: string \}, text: string, readTo: MessagePosition\): Promise<void>/)
  assert.match(notices, /if \(!current\(\)\) \{ this\.replyFailed\(hint\.chatId, title\); return \}/)
  assert.match(notices, /void this\.host\.reply!\(hint\.chatId, target, words, readTo\)\.catch\(\(\) => this\.replyFailed\(hint\.chatId, title\)\)/)
  assert.match(notices, /private replyFailed\(chatId: string, title: string\): void \{/)
  assert.ok(notices.includes(`tr('${failed}')`))
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /reply: \(chatId: string, message: \{ id: string; position: MessagePosition; categoryId\?: string \}, text: string, readTo: MessagePosition\) => this\.notificationReply\(chatId, message, text, readTo\),/)
  assert.doesNotMatch(session, /void this\.notificationReply\(/)
  const reply = session.slice(session.indexOf('  async notificationReply('), session.indexOf('  async notificationRead('))
  assert.doesNotMatch(reply, /\) return\n/)
})

test('④-b an inquiry room\'s notification reply that is not taken says so too', () => {
  const notices = readFileSync('src/main/accounts/inquiry-notifications.ts', 'utf8')
  assert.match(notices, /if \(!current\(\)\) \{ this\.replyFailed\(room\); return \}/)
  assert.match(notices, /\.catch\(\(\) => this\.replyFailed\(room\)\)/)
  assert.ok(notices.includes(`tr('${failed}')`))
})

test('④-c the words in English and Russian', () => {
  assert.equal(typeof (en as Record<string, string>)[failed], 'string')
  assert.equal(typeof (ru as Record<string, string>)[failed], 'string')
})
