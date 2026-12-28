import type Database from 'better-sqlite3-multiple-ciphers'
import { createHash } from 'node:crypto'
import { identifier, outgoingText } from '../../shared/validation'
import { insertForwardJob, jobTopic } from './forward-job-table'

// #355 (tdesktop ShareBox::DefaultForwardCallback, share_box.cpp:2184-2191 @be80088b6): the words written in the share box go to
// each chat chosen as the person's own message, before what is forwarded there. Written in the forward's own transaction: a
// forward that is refused leaves no comment behind it, and one pressed again — its receipt is there — sends none twice.
export interface ForwardComment { id: string; text: string; isSilent: boolean; messageIds: Readonly<Record<string, string>> }
export interface CommentedForward { request: { id: string; targets: readonly { chatId: string }[] }; topics?: Readonly<Record<string, string>>; comment?: ForwardComment }

export function withForwardComment<T>(db: Database.Database, uid: string, command: CommentedForward, forward: () => T): T {
  const comment = command.comment
  if (!comment) return forward()
  const receipt = db.prepare('SELECT 1 FROM forward_receipts WHERE operation_id=?')
  return db.transaction(() => {
    if (!receipt.get(command.request.id)) {
      const id = identifier(comment.id)
      if (id === command.request.id || receipt.get(id) || outgoingText(comment.text) !== comment.text || typeof comment.isSilent !== 'boolean') throw new Error('Invalid forward comment')
      const targets = command.request.targets.map(({ chatId }) => ({ chatId, messageIds: [identifier(comment.messageIds[chatId])], ...jobTopic(command.topics, chatId) }))
      if (new Set(targets.map(target => target.messageIds[0])).size !== targets.length) throw new Error('Invalid forward comment')
      for (const target of targets) if (db.prepare('SELECT 1 FROM intents WHERE id=?').get(target.messageIds[0])) throw new Error('Invalid forward comment')
      const content = { kind: 'texts' as const, items: [{ text: comment.text, isSilent: comment.isSilent }] }
      const digest = createHash('sha256').update(JSON.stringify({ uid, comment: command.request.id, content })).digest('hex')
      db.prepare('INSERT INTO forward_receipts(operation_id,request_digest,content_digest) VALUES(?,?,?)').run(id, digest, digest)
      insertForwardJob(db, uid, id, content, targets)
    }
    return forward()
  })()
}
