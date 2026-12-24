import type Database from 'better-sqlite3-multiple-ciphers'
import { maxQueuedMessages } from '../../shared/delivery'
import { writtenQueued } from './queued-counts'
import type { TextSendWire } from '../../shared/model'
import { identifier, sendableText } from '../../shared/validation'
import { textDigest } from '../messaging/text-identity'
import { storageNow } from './storage-clock'

// Backlog #56: a reply written in a notification goes into the queue as the person's own text message, the way tdesktop's
// Manager::notificationReplied sends it with clearDraft false (window/notifications_manager.cpp:1436) — what the chat's
// composer holds, its words and its reply, stays as it is (the composer's own send, delivery-worker 'enqueue', consumes
// them). The same press again under the same id is the same message.
export type NoticeReplyCommand = { kind: 'enqueue-notice-reply'; wire: TextSendWire }
export function executeNoticeReply(db: Database.Database, uid: string, command: NoticeReplyCommand): unknown {
  const wire = command.wire
  identifier(wire.id); identifier(wire.chatId)
  if (wire.senderId !== uid || wire.type !== 'text' || wire.isEncrypted !== false || wire.protocolVersion !== 3 || !sendableText(wire.text) ||
    (wire.replyToId !== undefined && identifier(wire.replyToId) !== wire.replyToId) || wire.peerUid !== undefined) throw new Error('Invalid notice reply')
  const digest = textDigest(wire)
  return db.transaction(() => {
    const old = db.prepare('SELECT chat_id,digest FROM intents WHERE id=?').get(wire.id) as { chat_id: string; digest: string } | undefined
    if (old) { if (old.chat_id !== wire.chatId || old.digest !== digest) throw Object.assign(new Error('Intent conflict'), { deliveryCode: 'conflict' }); return null }
    // A 1:1 this account opened that the server has not made yet has no notification to answer.
    if (db.prepare('SELECT 1 FROM pending_directs WHERE chat_id=?').get(wire.chatId)) throw new Error('Invalid notice reply')
    if (writtenQueued(db) >= maxQueuedMessages) throw Object.assign(new Error('Outbox full'), { deliveryCode: 'capacity' })
    db.prepare("INSERT INTO intents(id,chat_id,wire,digest,created_at,state) VALUES(?,?,?,?,?,'queued')").run(wire.id, wire.chatId, JSON.stringify(wire), digest, storageNow())
    return null
  })()
}
