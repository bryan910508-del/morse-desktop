import type Database from 'better-sqlite3-multiple-ciphers'
import type { PollSendWire } from '../../shared/model'
import type { ReplyBinding } from '../../shared/reply-draft'
import { pollDraftWire, sentPoll } from '../../shared/poll-draft'
import { maxQueuedMessages } from '../../shared/delivery'
import { writtenQueued } from './queued-counts'
import { identifier } from '../../shared/validation'
import { textDigest } from '../messaging/text-identity'
import { requireReply } from './reply-draft-table'
import { storageNow } from './storage-clock'

// #1191: a poll in the queue beside the texts, in the order it was made and under the same identity rules (tdesktop Polls::create →
// histories.sendPreparedMessage). The draft being written in its room stays; the reply it was sent with is used up.
export type PollSendCommand = { kind: 'enqueue-poll'; wire: PollSendWire; reply: ReplyBinding | null }
const carried = new Set(['id', 'chatId', 'senderId', 'type', 'text', 'isSilent', 'isEncrypted', 'protocolVersion', 'replyToId', 'categoryId'])
export function pollSendWire(wire: PollSendWire, uid: string): PollSendWire {
  identifier(wire.id); identifier(wire.chatId)
  const own = pollDraftWire(sentPoll({ question: wire.pollQuestion, options: wire.pollOptions, anonymous: wire.pollIsAnonymous, multipleAnswers: wire.pollMultipleAnswers, quiz: wire.pollIsQuiz,
    correctOption: wire.pollCorrectOption, canRevote: wire.pollCanRevote, shuffleOptions: wire.pollShuffleOptions }))
  const poll = Object.fromEntries(Object.entries(wire).filter(([key]) => !carried.has(key)))
  if (wire.senderId !== uid || wire.type !== 'poll' || wire.text !== '' || typeof wire.isSilent !== 'boolean' || wire.isEncrypted !== false || wire.protocolVersion !== 3 ||
    (wire.replyToId !== undefined && identifier(wire.replyToId) !== wire.replyToId) || (wire.categoryId !== undefined && (typeof wire.categoryId !== 'string' || wire.categoryId.length > 160)) ||
    Object.keys(poll).length !== Object.keys(own).length || Object.entries(own).some(([key, value]) => JSON.stringify(poll[key]) !== JSON.stringify(value))) throw new Error('Invalid poll')
  return wire
}
export function executePollSend(db: Database.Database, uid: string, command: PollSendCommand): null {
  const wire = pollSendWire(command.wire, uid), digest = textDigest(wire)
  db.transaction(() => {
    const old = db.prepare('SELECT chat_id,digest,forward_operation_id FROM intents WHERE id=?').get(wire.id) as { chat_id: string; digest: string; forward_operation_id: string | null } | undefined
    if (old) {
      if (old.forward_operation_id || old.chat_id !== wire.chatId || old.digest !== digest) throw Object.assign(new Error('Intent conflict'), { deliveryCode: 'conflict' })
      return
    }
    requireReply(db, wire.chatId, command.reply, wire.replyToId)
    if (writtenQueued(db) >= maxQueuedMessages) throw Object.assign(new Error('Outbox full'), { deliveryCode: 'capacity' })
    db.prepare("INSERT INTO intents(id,chat_id,wire,digest,created_at,state) VALUES(?,?,?,?,?,'queued')").run(wire.id, wire.chatId, JSON.stringify(wire), digest, storageNow())
    if (command.reply) db.prepare('DELETE FROM reply_drafts WHERE chat_id=? AND selection_id=?').run(wire.chatId, command.reply.selectionId)
  })()
  return null
}
