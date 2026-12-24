import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import * as notices from '../../src/main/messaging/notifications'
import { AccountSession } from '../../src/main/accounts/session'

// Backlog #56, macOS (review 11-27 13:1x — Telegram's form): a chat's notification takes a reply and «읽음으로 표시», as
// tdesktop's do (platform/mac/notifications_manager_mac_un.mm:303-342 UNTextInputNotificationAction «reply» and
// «markAsRead»; received :148-180 → Manager::notificationReplied, window/notifications_manager.cpp:1417-1458). A reply goes
// into that chat as the person's own text — in a group, as a reply to the notified message (:1425-1434) — without touching
// what the composer holds (clearDraft false, :1436), and the chat is read to its end (ApiWrap::sendAction readTillEnd,
// apiwrap.cpp:3838-3852); «읽음» is the reply with no words (:1460-1466). Neither shows where the notification hides the
// words, nor on this account's own message; no reply where the room takes no text, nor for a channel's post (:1095-1106).
// An inquiry room's notification does the same in its room (review 13:1x ②). Windows stays as it is (plan, L).

test('what a notification offers: tdesktop\'s rules', () => {
  const rule = (notices as Record<string, unknown>).notificationActions as ((facts: { detailed: boolean; own: boolean; writable: boolean; channelPost: boolean }) => { reply: boolean; read: boolean }) | undefined
  assert.equal(typeof rule, 'function', 'notificationActions')
  const facts = { detailed: true, own: false, writable: true, channelPost: false }
  assert.deepEqual(rule!(facts), { reply: true, read: true })
  assert.deepEqual(rule!({ ...facts, detailed: false }), { reply: false, read: false }, 'words hidden (no preview, the app locked)')
  assert.deepEqual(rule!({ ...facts, own: true }), { reply: false, read: false }, 'this account\'s own message')
  assert.deepEqual(rule!({ ...facts, writable: false }), { reply: false, read: true }, 'a room that takes no text')
  assert.deepEqual(rule!({ ...facts, channelPost: true }), { reply: false, read: true }, 'a channel\'s post')
})

test('the queue takes a notification\'s reply as its own message, leaving the composer\'s words and reply alone', async () => {
  const module = await import('../../src/main/storage/notice-reply-table' as string).catch(() => null) as { executeNoticeReply?: (db: Database.Database, uid: string, command: unknown) => unknown } | null
  assert.ok(module?.executeNoticeReply, 'notice-reply-table.ts executeNoticeReply')
  const db = new Database(':memory:')
  db.exec(`CREATE TABLE intents (sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, chat_id TEXT NOT NULL, wire TEXT, digest TEXT NOT NULL, created_at REAL NOT NULL,
      state TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', upload TEXT, source BLOB, source_digest TEXT, upload_request_digest TEXT, forward_operation_id TEXT);
    CREATE TABLE local_drafts (chat_id TEXT PRIMARY KEY, text TEXT NOT NULL); CREATE TABLE reply_drafts (chat_id TEXT PRIMARY KEY, selection_id TEXT NOT NULL, message_id TEXT NOT NULL);
    CREATE TABLE pending_directs (chat_id TEXT PRIMARY KEY, peer_uid TEXT UNIQUE NOT NULL);`)
  db.prepare('INSERT INTO local_drafts(chat_id,text) VALUES(?,?)').run('g1', '쓰던 글')
  db.prepare('INSERT INTO reply_drafts(chat_id,selection_id,message_id) VALUES(?,?,?)').run('g1', 's1', 'other')
  const wire = { id: 'r1', chatId: 'g1', senderId: 'me', type: 'text', text: '알림에서 답장', isSilent: false, isEncrypted: false, protocolVersion: 3, replyToId: 'm9' }
  module!.executeNoticeReply!(db, 'me', { kind: 'enqueue-notice-reply', wire })
  assert.deepEqual((db.prepare('SELECT id, chat_id, state FROM intents').all() as unknown[]), [{ id: 'r1', chat_id: 'g1', state: 'queued' }])
  assert.deepEqual(JSON.parse((db.prepare('SELECT wire FROM intents').get() as { wire: string }).wire), wire)
  assert.equal((db.prepare('SELECT text FROM local_drafts').get() as { text: string }).text, '쓰던 글', 'the composer keeps its words')
  assert.equal((db.prepare('SELECT message_id FROM reply_drafts').get() as { message_id: string }).message_id, 'other', 'and its reply')
  module!.executeNoticeReply!(db, 'me', { kind: 'enqueue-notice-reply', wire })
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM intents').get() as { n: number }).n, 1, 'the same press again: once')
  assert.throws(() => module!.executeNoticeReply!(db, 'me', { kind: 'enqueue-notice-reply', wire: { ...wire, text: '다른 글' } }), 'another body under the same id')
  assert.throws(() => module!.executeNoticeReply!(db, 'me', { kind: 'enqueue-notice-reply', wire: { ...wire, id: 'r2', senderId: 'someone' } }))
})

test('main: a reply goes to the chat — in a group as a reply to the message — and reads it to the end; «읽음» only reads', async () => {
  const proto = AccountSession.prototype as unknown as {
    notificationReply(this: unknown, chatId: string, message: { id: string; position: unknown; categoryId?: string }, text: string): Promise<void>
    notificationRead(this: unknown, chatId: string, position: unknown): Promise<void>
  }
  assert.equal(typeof proto.notificationReply, 'function'); assert.equal(typeof proto.notificationRead, 'function')
  const sent: unknown[] = [], read: unknown[] = []
  // Release security pass 12-01 P3 ⑦: main also looks at the block list (profile · contacts) before a reply goes.
  const owner = (kind: string) => ({ closed: false, locked: false, profile: { uid: 'me' }, contacts: { snapshot: { blocked: [] } },
    index: new Map([['c1', { summary: { kind, participantUids: ['me', 'you'] } }]]),
    delivery: { enqueueNoticeReply: async (...args: unknown[]) => { sent.push(args) } },
    reads: { observePressed: async (...args: unknown[]) => { read.push(args); return true } } })
  const position = { seconds: 10, nanoseconds: 0, id: 'm9' }
  await proto.notificationReply.call(owner('group'), 'c1', { id: 'm9', position, categoryId: 'cat1' }, '네')
  const [chatId, text, id, replyTo, category] = sent[0] as unknown[]
  assert.deepEqual([chatId, text, typeof id, replyTo, category], ['c1', '네', 'string', 'm9', 'cat1'])
  assert.deepEqual(read[0], ['c1', position], 'and the chat is read to the notified message')
  await proto.notificationReply.call(owner('direct'), 'c1', { id: 'm9', position }, '네')
  assert.equal((sent[1] as unknown[])[3], undefined, 'a 1:1: no reply to it, as tdesktop leaves a user chat\'s reply plain')
  await proto.notificationRead.call(owner('direct'), 'c1', position)
  assert.equal(read.length, 3)
  const locked = { ...owner('direct'), locked: true }
  // Review 11-30 18:0x ④: refused, so the notification can say so (messaging/notifications.ts replyFailed).
  await assert.rejects(proto.notificationReply.call(locked, 'c1', { id: 'm9', position }, '네'))
  assert.equal(sent.length, 2, 'the app locked: nothing goes')
})

test('the wiring: macOS shows the reply field and «읽음으로 표시»; a press is checked as the click is; a read the person pressed passes the window\'s gate', () => {
  const platform = readFileSync('src/main/platform/notifications.ts', 'utf8')
  assert.match(platform, /hasReply: process\.platform === 'darwin' && Boolean\(actions\?\.reply\)/)
  assert.match(platform, /actions: process\.platform === 'darwin' && actions\?\.read \? \[\{ type: 'button', text: tr\('읽음으로 표시'\) \}\] : \[\]/)
  assert.match(platform, /notification\.on\('reply', \(_event, reply\) => \{ if \(!disposed\) actions\?\.reply\?\.\(reply\) \}\)/)
  assert.match(platform, /notification\.on\('action', \(\) => \{ if \(!disposed\) actions\?\.read\?\.\(\) \}\)/)
  const chats = readFileSync('src/main/messaging/notifications.ts', 'utf8')
  assert.match(chats, /const actions = notificationActions\(\{ detailed: view === 'preview', own: message\.senderId === this\.uid, writable: this\.host\.canReply\?\.\(hint\.chatId\) === true, channelPost: message\.kind === 'channelPost' \}\)/)
  assert.match(chats, /const current = \(\): boolean => this\.displayed\.get\(key\) === entry && this\.active\(signal\) && Boolean\(this\.message\(entry\.doc, hint\.chatId, false\)\)/)
  const read = readFileSync('src/main/messaging/read-sync.ts', 'utf8')
  assert.match(read, /async observePressed\(chatId: string, target: MessagePosition\): Promise<boolean> \{\n\s+if \(!this\.active\(this\.generation\.signal\) \|\| !this\.eligible\(chatId, target\)\) return false/)
  const index = readFileSync('src/main/index.ts', 'utf8')
  assert.match(index, /show: \(content, click, dismiss, actions\) => notifiesNow\(\) \? notifications\.show\(uid, \{ \.\.\.content, title: withTargetAccount\([^\n]*\) \}, click, dismiss, actions\) : null/)
  const inquiry = readFileSync('src/main/accounts/inquiry-notifications.ts', 'utf8')
  assert.match(inquiry, /notificationActions\(\{ detailed: view === 'preview', own: false, writable: true, channelPost: false \}\)/)
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /reply: \(inquiryId, text\) => \{ if \(this\.closed \|\| this\.locked\) throw new Error\(tr\('화면 잠금을 해제해 주세요\.'\)\); return this\.channelInquiries\.noticeReply\(inquiryId, text\) \}/)
  assert.match(session, /read: inquiryId => this\.inquiryRows\.readRoom\(inquiryId\)/)
  for (const file of ['src/shared/i18n/en.json', 'src/shared/i18n/ru.json']) assert.ok((JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>)['읽음으로 표시'], file)
})
