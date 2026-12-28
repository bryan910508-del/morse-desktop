import { createHash } from 'node:crypto'
import type Database from 'better-sqlite3-multiple-ciphers'
import { forwardBatchRequest } from '../../shared/forward-batch'
import { outgoingText } from '../../shared/validation'
import type { TextSendWire } from '../../shared/model'
import { eventWire, type EventFields } from '../../shared/event-date'
import type { ForwardRequest } from '../../shared/forward'
import type { ForwardBatchCommand } from './forward-batch-protocol'
import { clearForwardBatch } from './forward-batch-protocol'
import { forwardedFields, forwardMediaDigest, forwardMediaMeta, forwardMediaUploads } from './forward-media-table'
import { forwardOriginalsFit, insertForwardJob, jobTopic } from './forward-job-table'
import type { ForwardJobItem } from './forward-job-protocol'

const hash = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const conflict = (): Error => Object.assign(new Error('Forward batch identity conflict'), { deliveryCode: 'conflict' })
// A text's copy: the forward queue and a scheduled forward (accounts/scheduled-forward.ts) write the same wire.
export function forwardTextWire(uid: string, request: Pick<ForwardRequest, 'source' | 'drop'>, target: { chatId: string; messageId: string }, text: string, isSilent: boolean, event?: EventFields): TextSendWire {
  return { id: target.messageId, chatId: target.chatId, senderId: uid, type: 'text', text, isSilent, isEncrypted: false, protocolVersion: 3, ...eventWire(text, event), ...forwardedFields(request) }
}
export function executeForwardBatch(db: Database.Database, uid: string, command: ForwardBatchCommand): unknown {
  try {
    const request = forwardBatchRequest(command.request), requestDigest = hash({ uid, request })
    return db.transaction(() => {
      const old = db.prepare('SELECT request_digest,content_digest FROM forward_receipts WHERE operation_id=?').get(request.id) as { request_digest: string; content_digest: string } | undefined
      if (old && old.request_digest !== requestDigest) throw conflict()
      if (command.kind === 'forward-batch-known') return Boolean(old)
      if (command.content.length !== request.sources.length) throw new Error('Forward source count mismatch')
      const contentDigest = hash(command.content.map(item => {
        if (item.kind === 'media') return { kind: 'media', digest: forwardMediaDigest(item.media) }
        if (item.kind !== 'text' || typeof item.isSilent !== 'boolean') throw new Error('Invalid forward source')
        outgoingText(item.text)
        return item
      }))
      if (old) { if (old.content_digest !== contentDigest) throw conflict(); return }
      // Backlog #53 step 4-b: the batch goes as one forward job — every chat its copies in the sources' order, chat by chat
      // as the queue has room; a medium's bytes kept once for the job when some chat's copy uploads them.
      const chatIds = request.targets.map(target => target.chatId)
      const parts = command.content.flatMap((item, index) => item.kind === 'media' && forwardMediaUploads(item.media, chatIds) ? [{ item: index, bytes: item.media.parts.map(part => part.bytes) }] : [])
      if (parts.some(own => !own.bytes.length)) throw new Error('Forward media bytes missing')
      forwardOriginalsFit(db, parts.reduce((sum, own) => sum + own.bytes.reduce((size, bytes) => size + bytes.length, 0), 0))
      for (const target of request.targets) for (const id of target.messageIds) if (db.prepare('SELECT 1 FROM intents WHERE id=?').get(id)) throw conflict()
      const items = command.content.map((item, index): ForwardJobItem => ({ ...(item.kind === 'media' ? { kind: 'media' as const, media: forwardMediaMeta(item.media) } : { kind: 'text' as const, text: item.text, isSilent: item.isSilent, ...(item.event ? { event: item.event } : {}), ...(item.postCard ? { postCard: item.postCard } : {}) }),
        source: request.sources[index]!, ...(request.drop ? { drop: request.drop } : {}) }))
      db.prepare('INSERT INTO forward_receipts(operation_id,request_digest,content_digest) VALUES(?,?,?)').run(request.id, requestDigest, contentDigest)
      insertForwardJob(db, uid, request.id, { kind: 'media', items }, request.targets.map(target => ({ chatId: target.chatId, messageIds: target.messageIds, ...jobTopic(command.topics, target.chatId) })), parts)
      // The job, its kept originals and the receipt commit together.
    })()
  } finally { if (command.kind === 'enqueue-forward-batch') clearForwardBatch(command.content) }
}
