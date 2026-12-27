import assert from 'node:assert/strict'
import { test } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import { executeShareText } from '../../src/main/storage/forward-table'
import { forwardJobWaiting } from '../../src/main/storage/forward-job-table'
import { forwardJobsTable } from '../../src/main/storage/forward-job-protocol'

// Backlog #53 step 4-a (reports/desktop/2026-11-27-forward-cap-lift.md §7, review 11-27 12:5x): a channel post's share —
// its card in each chat, or its media copies where the server shared it — goes as a forward job too, its wires made before
// as they were (a chat's copies may be several messages, the card one), chat by chat as the queue has room.
const me = 'RAk6me'
function db(): Database.Database {
  const value = new Database(':memory:')
  value.exec(`CREATE TABLE forward_receipts (operation_id TEXT PRIMARY KEY, request_digest TEXT NOT NULL, content_digest TEXT NOT NULL);
    CREATE TABLE intents (sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, chat_id TEXT NOT NULL, wire TEXT, digest TEXT NOT NULL, created_at REAL NOT NULL,
      state TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', upload TEXT, source BLOB, source_digest TEXT, upload_request_digest TEXT, forward_operation_id TEXT);`)
  value.exec(forwardJobsTable)
  return value
}
const rows = (value: Database.Database) => (value.prepare('SELECT wire FROM intents WHERE wire IS NOT NULL ORDER BY sequence').all() as { wire: string }[]).map(row => JSON.parse(row.wire) as Record<string, unknown>)
const card = '📢 [채널] 채널을 공유했어요\nhttps://talky-a38c3.web.app/channel/ch1/post/p1'
const bucket = 'talky-a38c3.firebasestorage.app'
const copy = (name: string) => `gs://${bucket}/chat_media/chpost_ch1/g17_${name}`
const pictures = [{ kind: 'image', urls: [copy('a.jpg')], caption: '글귀', metadata: { mediaWidthPx: 800, mediaHeightPx: 600 } }, { kind: 'image', urls: [copy('b.jpg')], caption: '', metadata: { mediaWidthPx: 400, mediaHeightPx: 400 } }]

test('a card into a hundred chats: eighty wait, the job holds twenty; a card is what it was; a new 1:1 keeps its peer', () => {
  const value = db()
  const targets = [{ chatId: 'new1', messageId: 'm0', peerUid: 'u1' }, ...Array.from({ length: 99 }, (_, i) => ({ chatId: `c${i + 1}`, messageId: `m${i + 1}` }))]
  executeShareText(value, me, { kind: 'enqueue-share-text', request: { id: 'op1', targets }, text: card, newChatAutoDelete: 86400 } as never)
  const queued = rows(value)
  assert.equal(queued.length, 80)
  assert.deepEqual(queued[0], { id: 'm0', chatId: 'new1', senderId: me, type: 'text', text: card, isSilent: false, isEncrypted: false, protocolVersion: 3,
    peerUid: 'u1', chatType: 'direct', autoDeleteSeconds: 86400, autoDeleteMyOnly: false })
  assert.deepEqual(queued[1], { id: 'm1', chatId: 'c1', senderId: me, type: 'text', text: card, isSilent: false, isEncrypted: false, protocolVersion: 3 })
  assert.equal(forwardJobWaiting(value, me, 'c95').length, 1, 'the 96th chat waits in the job')
  assert.equal(executeShareText(value, me, { kind: 'share-text-known', request: { id: 'op1', targets: targets.map(target => ({ ...target })) } } as never), true)
})

test('copies of two messages in each of fifty chats: forty chats\' copies wait, whole; the rest in the job', () => {
  const value = db()
  const targets = Array.from({ length: 50 }, (_, i) => ({ chatId: `c${i}`, messageId: `m${i}` }))
  const copies = Object.fromEntries(targets.map(target => [target.chatId, pictures]))
  executeShareText(value, me, { kind: 'enqueue-share-text', request: { id: 'op2', targets }, text: card, channelCopies: { source: { channelId: 'ch1', postId: 'p1' }, copies } } as never)
  const queued = rows(value)
  assert.equal(queued.length, 80)
  assert.deepEqual(queued.slice(0, 2).map(wire => [wire.chatId, wire.type, wire.imageCaption, wire.forwardSource]), [
    ['c0', 'image', '글귀', { kind: 'channel', roomId: 'ch1', messageId: 'p1' }], ['c0', 'image', undefined, { kind: 'channel', roomId: 'ch1', messageId: 'p1' }]])
  assert.equal(queued[0]!.id, 'm0')
  const waiting = forwardJobWaiting(value, me, 'c45')
  assert.deepEqual(waiting.map(row => row.wire.type), ['image', 'image'], 'a waiting chat shows both its copies')
})
