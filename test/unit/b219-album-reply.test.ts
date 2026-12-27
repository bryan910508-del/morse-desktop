import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import { executeUpload } from '../../src/main/storage/upload-table'
import type { MediaSendWire } from '../../src/shared/model'

// backlog #219 (review 12-06 14:08 ②) @42f8a36d4: photos past ten go as albums of ten (-56), files and a mixed pick as one
// message each (D1 · B518). With a reply chosen, tdesktop answers that message with every one of them — one SendAction,
// its replyTo included, for every group (history_widget.cpp:8061 · :8080-8084 → apiwrap.cpp:4353 FileLoadTaskOptions(action)),
// as Android's «모든 메시지에 답장» does. Morse sent the reply with the first message only (send-files-box.tsx), because the
// device queue spends the reply draft on the message that carries it. The draft now stays until the last of them goes.
const me = 'me', chat = 'chat1', binding = { selectionId: 'sel-1', messageId: 'm-9' }
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const md5 = (bytes: Uint8Array) => createHash('md5').update(bytes).digest('base64')
function queue(): Database.Database {
  const db = new Database(':memory:')
  db.exec(`CREATE TABLE reply_drafts (chat_id TEXT PRIMARY KEY, selection_id TEXT NOT NULL, message_id TEXT NOT NULL);
    CREATE TABLE intents (sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, chat_id TEXT NOT NULL, wire TEXT, digest TEXT NOT NULL, created_at REAL NOT NULL,
      state TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', upload TEXT, source BLOB, source_digest TEXT, upload_request_digest TEXT, forward_operation_id TEXT, queued TEXT);
    CREATE TABLE upload_parts (intent_id TEXT NOT NULL, part_index INTEGER NOT NULL, descriptor TEXT NOT NULL, source BLOB NOT NULL, url TEXT, PRIMARY KEY(intent_id,part_index));`)
  db.prepare('INSERT INTO reply_drafts(chat_id,selection_id,message_id) VALUES(?,?,?)').run(chat, binding.selectionId, binding.messageId)
  return db
}
function replying(id: string, keepReply: boolean) {
  const bytes = new Uint8Array(Buffer.from(`file ${id}`))
  const wire = { id, chatId: chat, senderId: me, type: 'file', text: 'a.pdf', mediaUrl: '', isSilent: false, isEncrypted: false, protocolVersion: 3, fileName: 'a.pdf', fileSize: bytes.byteLength, replyToId: binding.messageId } as unknown as MediaSendWire
  const parts = [{ upload: { id, chatId: chat, name: 'a.pdf', kind: 'file' as const, size: bytes.byteLength, contentType: 'application/octet-stream',
    path: `chat_files/${chat}/${id}.bin`, sha256: sha(bytes), md5: md5(bytes), session: null }, bytes }]
  return { kind: 'enqueue-attachment' as const, request: { id, chatId: chat, senderId: me, caption: '', itemIds: [`${id}-0`], reply: binding, ...(keepReply ? { keepReply: true } : {}) }, wire, parts } as Parameters<typeof executeUpload>[2]
}
const drafted = (db: Database.Database) => db.prepare('SELECT selection_id FROM reply_drafts WHERE chat_id=?').get(chat) as { selection_id: string } | undefined

test('A219-1 a reply chosen goes with every message of one send; the draft is spent with the last', () => {
  const db = queue()
  executeUpload(db, me, replying('F1', true))
  assert.equal(drafted(db)?.selection_id, 'sel-1', 'a message with more after it leaves the reply drafted')
  executeUpload(db, me, replying('F2', true))
  executeUpload(db, me, replying('F3', false))
  assert.equal(drafted(db), undefined, 'the last spends it')
  const replies = (db.prepare('SELECT wire FROM intents ORDER BY sequence').all() as { wire: string }[]).map(row => (JSON.parse(row.wire) as { replyToId?: string }).replyToId)
  assert.deepEqual(replies, ['m-9', 'm-9', 'm-9'], 'each answers the message chosen')
})

test('A219-2 the box hands the reply to every message and says which one is not the last; the bridge carries it to the queue', () => {
  const box = readFileSync('src/renderer/src/boxes/send-files-box.tsx', 'utf8')
  assert.match(box, /await sender\.send\(words, group, video, \{ hd: pick, first: at === 0, more: at < groups\.length - 1,/)
  assert.match(box, /window\.morse\.sendAttachment\(accountUid, chatId, draft\.id, caption, itemIds, reply\(\), video, options\?\.silent === true, options\?\.later, options\?\.more === true\)/)
  assert.doesNotMatch(box, /first \? reply\(\) : null/)
  const preload = readFileSync('src/preload/index.ts', 'utf8'), main = readFileSync('src/main/index.ts', 'utf8')
  assert.match(preload, /sendAttachment: \(uid, chatId, id, caption, itemIds, reply, video, silent, later, more\) => ipcRenderer\.invoke\('morse:send-attachment', uid, chatId, id, caption, itemIds, reply, video, silent, later, more\)/)
  assert.match(main, /handle\('send-attachment', \(uid, chatId, id, caption, itemIds, reply, video, silent, later, more\) =>/)
  assert.match(main, /replyBinding\(reply\), videoFacts\(video\), silent === true, attachmentLater\(later\), more === true\)/)
  const session = readFileSync('src/main/accounts/session.ts', 'utf8'), outbox = readFileSync('src/main/messaging/outbox.ts', 'utf8')
  assert.match(session, /this\.delivery\.enqueueAttachment\(chatId, id, trimChatInput\(caption\), itemIds, reply, \(\) => this\.pressedSend\(chatId, reply\), video, false, silent, later \? this\.queuedSend\(chatId, later\) : undefined, more\)/)
  assert.match(outbox, /const request = \{ id: messageId, chatId, senderId: this\.uid, caption, itemIds, reply, \.\.\.\(queued \? \{ queued \} : \{\}\), \.\.\.\(reply && keepReply \? \{ keepReply: true as const \} : \{\}\) \}/)
})

test('A219-3 the receipt of a press does not hang on it: a send asked again after a lost answer is the same message', () => {
  const table = readFileSync('src/main/storage/upload-table.ts', 'utf8')
  const digest = table.slice(table.indexOf('function requestDigest('), table.indexOf('function queuedSend('))
  assert.doesNotMatch(digest, /keepReply/)
  assert.match(table, /if \(request\.reply && !request\.keepReply\) db\.prepare\('DELETE FROM reply_drafts WHERE chat_id=\? AND selection_id=\?'\)/)
})
