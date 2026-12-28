import type Database from 'better-sqlite3-multiple-ciphers'
import { createHash } from 'node:crypto'
import { textForwardBatchRequest, type TextForwardBatchRequest } from '../../shared/forward-text-batch'
import { outgoingText } from '../../shared/validation'
import { storageNow } from './storage-clock'
import { feedForwardJobs, jobTopic } from './forward-job-table'
import { forwardWireSource } from '../../shared/channel-inquiries'

export type ForwardTextBatchCommand =
  | { kind: 'forward-texts-known'; request: TextForwardBatchRequest }
  | { kind: 'enqueue-forward-texts'; request: TextForwardBatchRequest; content: { text: string; isSilent: boolean; event?: import('../../shared/event-date').EventFields }[]; topics?: Readonly<Record<string, string>>; comment?: import('./forward-comment').ForwardComment }
const hash = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const conflict = (): Error => Object.assign(new Error('Forward batch identity conflict'), { deliveryCode: 'conflict' })
export function executeForwardTexts(db: Database.Database, uid: string, command: ForwardTextBatchCommand): unknown {
  const request = textForwardBatchRequest(command.request), requestDigest = hash({ uid, request })
  return db.transaction(() => {
    const old = db.prepare('SELECT request_digest,content_digest FROM forward_receipts WHERE operation_id=?').get(request.id) as { request_digest: string; content_digest: string } | undefined
    if (old && old.request_digest !== requestDigest) throw conflict()
    if (command.kind === 'forward-texts-known') return Boolean(old)
    if (command.content.length !== request.sources.length) throw new Error('Forward source count mismatch')
    for (const source of command.content) { outgoingText(source.text); if (typeof source.isSilent !== 'boolean') throw new Error('Invalid forward source') }
    const contentDigest = hash(command.content)
    if (old) { if (old.content_digest !== contentDigest) throw conflict(); return }
    for (const target of request.targets) for (const id of target.messageIds) if (db.prepare('SELECT 1 FROM intents WHERE id=?').get(id)) throw conflict()
    db.prepare('INSERT INTO forward_receipts(operation_id,request_digest,content_digest) VALUES(?,?,?)').run(request.id, requestDigest, contentDigest)
    // Backlog #53 step 2: the copies go as a forward job (forward-job-table.ts), chat by chat as the queue has room; each
    // chat's messages in the sources' order, each the person's own text (no header), as this batch always sent them.
    db.prepare('INSERT INTO forward_jobs(operation_id,content,targets,next,created_at) VALUES(?,?,?,0,?)')
      .run(request.id, JSON.stringify({ kind: 'texts', items: command.content.map(source => ({ text: source.text, isSilent: source.isSilent, ...(source.event ? { event: source.event } : {}) })), origin: request.sources.map(forwardWireSource) }),
        JSON.stringify(request.targets.map(target => ({ chatId: target.chatId, messageIds: target.messageIds, ...jobTopic(command.topics, target.chatId) }))), storageNow())
    feedForwardJobs(db, uid)
    // Drafts/replies belong to the individual composers and are never consumed by this batch.
  })()
}
