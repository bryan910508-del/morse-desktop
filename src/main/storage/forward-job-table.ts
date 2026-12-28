import type Database from 'better-sqlite3-multiple-ciphers'
import { createHash } from 'node:crypto'
import { maxQueuedMessages } from '../../shared/delivery'
import type { SendWire, TextSendWire } from '../../shared/model'
import { eventFields, eventWire } from '../../shared/event-date'
import { identifier, object, outgoingText } from '../../shared/validation'
import { textDigest } from '../messaging/text-identity'
import { storageNow } from './storage-clock'
import type { StoredIntent } from './delivery-protocol'
import { forwardHeaderShown, forwardMediaCopy, forwardUploadDigest } from './forward-media-table'
import { forwardTextWire } from './forward-batch-table'
import type { UploadDescriptor } from './upload-protocol'
import { forwardJobRoom, forwardJobUploads, maxForwardJobTargets, type ForwardJobContent, type ForwardJobOrigins, type ForwardJobTarget, type ForwardJobTexts } from './forward-job-protocol'
import type { ForwardWireSource } from '../../shared/model'
import { forwardWireSource } from '../../shared/channel-inquiries'

// Backlog #53 step 2 (reports/desktop/2026-11-27-forward-cap-lift.md §7): a forward kept as one job. Its copies go into the
// device queue chat by chat — tdesktop sends a forward one request per chat (apiwrap.cpp:4003-4050 @42f8a36d4) — at most
// forwardJobRoom of a job's copies waiting at a time and never past the queue's 100, so what one send costs (the drain reads
// every waiting row) stays as it is and a message the person writes meanwhile finds room. The rest is fed as copies leave
// (delivery-worker.ts feeds after every command that may free the queue).
// A job's request is the forward's own (its id the operation's, forward_receipts), its targets every chat with one id per
// message; each copy's wire is the one the forward's own path writes (executeForward · executeForwardTexts), byte for byte.
export interface ForwardJobRequest { id: string; targets: ForwardJobTarget[]; [key: string]: unknown }
export type ForwardJobCommand =
  | { kind: 'forward-job-known'; request: ForwardJobRequest }
  | { kind: 'enqueue-forward-job'; request: ForwardJobRequest; content: ForwardJobContent }
  | { kind: 'feed-forward-jobs' }
  | { kind: 'forward-job-waiting'; chatId: string }
  | { kind: 'forward-job-drop'; chatId: string; id: string }
  | { kind: 'forward-job-origins' }
  | { kind: 'forward-job-stop'; id: string; reason: string }
const hash = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const conflict = (): Error => Object.assign(new Error('Forward job identity conflict'), { deliveryCode: 'conflict' })
const invalid = (): Error => new Error('Invalid forward job')

function jobRequest(raw: ForwardJobRequest): ForwardJobRequest {
  const value = object(raw)
  if (typeof value.id !== 'string' || !value.id || !Array.isArray(value.targets) || !value.targets.length || value.targets.length > maxForwardJobTargets) throw invalid()
  const chats = new Set<string>(), ids = new Set<string>()
  const targets = value.targets.map(item => {
    const target = object(item), chatId = identifier(target.chatId)
    if (chats.has(chatId) || !Array.isArray(target.messageIds) || !target.messageIds.length) throw invalid()
    chats.add(chatId)
    const messageIds = target.messageIds.map(id => { const own = identifier(id); if (ids.has(own)) throw invalid(); ids.add(own); return own })
    return { chatId, messageIds, ...(target.peerUid !== undefined ? { peerUid: identifier(target.peerUid) } : {}) }
  })
  return { ...value, id: identifier(value.id), targets } as ForwardJobRequest
}
function jobContent(raw: ForwardJobContent, request: ForwardJobRequest): ForwardJobTexts {
  const value = object(raw)
  if (value.kind !== 'texts' || !Array.isArray(value.items) || !value.items.length) throw invalid()
  const items = value.items.map(item => {
    const own = object(item)
    if (typeof own.text !== 'string' || outgoingText(own.text) !== own.text || typeof own.isSilent !== 'boolean') throw invalid()
    const forwarded = own.forwarded === undefined ? undefined : object(own.forwarded)
    if (forwarded && (forwarded.isForwarded !== true || !forwarded.forwardSource || typeof forwarded.forwardSource !== 'object')) throw invalid()
    const event = own.event === undefined ? undefined : object(own.event), kept = event && eventFields(event.title, event.at)
    return { text: own.text, isSilent: own.isSilent, ...(kept ? { event: kept } : {}), ...(forwarded ? { forwarded: forwarded as NonNullable<ForwardJobTexts['items'][number]['forwarded']> } : {}) }
  })
  if (request.targets.some(target => target.messageIds.length !== items.length)) throw invalid()
  return { kind: 'texts', items }
}
// Where each chat's copies start among the job's rows (chat by chat, each chat's messages in order), and how many in all:
// every chat the same for texts, each chat its own for wires made before (step 4-a).
function layout(content: ForwardJobContent, targets: ForwardJobTarget[]): { starts: number[]; total: number } {
  const starts: number[] = []
  let total = 0
  for (const target of targets) { starts.push(total); total += content.kind === 'wires' ? target.wires?.length ?? 0 : content.items.length }
  return { starts, total }
}
const targetAt = (starts: number[], index: number): number => {
  let low = 0, high = starts.length - 1
  while (low < high) { const middle = (low + high + 1) >> 1; if (starts[middle]! <= index) low = middle; else high = middle - 1 }
  return low
}
// The copy of the job's row `index`. Its id is the chat's messageIds entry — '' once let go (dropForwardJobCopy). A media
// job's copy that uploads names that chat's own upload of each part (step 4-b), its bytes the job's item `item`'s.
interface JobCopy { wire: SendWire; uploads: UploadDescriptor[] | null; item: number }
// Decide-86b F4 (iOS destinationCategory, MorseForwardPreparationCoordinator.swift:577-582): the topic a forum chat's copies go
// to, as the outbox named it beside the request when the forward was made.
export function jobTopic(topics: Readonly<Record<string, string>> | undefined, chatId: string): { categoryId?: string } {
  const id = topics && Object.hasOwn(topics, chatId) ? topics[chatId] : undefined
  return typeof id === 'string' ? { categoryId: identifier(id) } : {}
}
const topicOf = (target: ForwardJobTarget): { categoryId?: string } => target.categoryId ? { categoryId: target.categoryId } : {}
function copyAt(uid: string, request: ForwardJobRequest, content: ForwardJobContent, index: number, starts: number[]): JobCopy {
  const at = targetAt(starts, index), target = request.targets[at]!, slot = index - starts[at]!, id = target.messageIds[slot]!
  if (content.kind === 'wires') return { wire: { ...target.wires![slot]!, id }, uploads: null, item: slot }
  if (content.kind === 'media') {
    const item = content.items[slot]!, own = { chatId: target.chatId, messageId: id || 'dropped' }, options = { source: item.source, ...(item.drop ? { drop: item.drop } : {}) }
    if (item.kind === 'text') return { wire: { ...forwardTextWire(uid, item.postCard ? { source: item.source } : options, own, item.text, item.isSilent, item.event), ...(item.postCard ? { postCard: item.postCard } : {}), ...topicOf(target), id }, uploads: null, item: slot }
    const copy = forwardMediaCopy(uid, options, item.media, own)
    return { wire: { ...copy.wire, ...topicOf(target), id }, uploads: copy.uploads && copy.uploads.map(upload => ({ ...upload, id })), item: slot }
  }
  const item = content.items[slot]!
  const wire: TextSendWire = { id, chatId: target.chatId, senderId: uid, type: 'text', text: item.text, isSilent: item.isSilent,
    isEncrypted: false, protocolVersion: 3, ...eventWire(item.text, item.event), ...(item.forwarded ?? {}), ...topicOf(target) }
  return { wire, uploads: null, item: slot }
}
// A job and its kept originals go together (done, or every copy let go). Only a media job keeps any.
const dropJob = (db: Database.Database, id: string, content: ForwardJobContent): void => {
  db.prepare('DELETE FROM forward_jobs WHERE operation_id=?').run(id)
  if (content.kind === 'media') db.prepare('DELETE FROM forward_job_parts WHERE operation_id=?').run(id)
}
// Step 4-b: 250 MB of originals kept on the device — the chats' own uploads and the jobs' kept originals together; a job's
// original counts once, whatever number of chats it names.
export function forwardOriginalsFit(db: Database.Database, added: number): void {
  const kept = db.prepare('SELECT (SELECT COALESCE(SUM(length(source)),0) FROM upload_parts) + (SELECT COALESCE(SUM(length(source)),0) FROM forward_job_parts) AS size').get() as { size: number }
  if (kept.size + added > 250 * 1024 * 1024) throw Object.assign(new Error('Forward media capacity'), { deliveryCode: 'capacity' })
}
// Step 4-b: a job is written with its originals, once — `parts` each item's bytes in part order (media items only).
export function insertForwardJob(db: Database.Database, uid: string, id: string, content: ForwardJobContent, targets: ForwardJobTarget[], parts: { item: number; bytes: Uint8Array[] }[] = []): void {
  db.prepare('INSERT INTO forward_jobs(operation_id,content,targets,next,created_at) VALUES(?,?,?,0,?)').run(id, JSON.stringify(content), JSON.stringify(targets), storageNow())
  const part = parts.length ? db.prepare('INSERT INTO forward_job_parts(operation_id,item_index,part_index,source) VALUES(?,?,?,?)') : null
  for (const own of parts) for (const [index, bytes] of own.bytes.entries()) part!.run(id, own.item, index, Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength))
  feedForwardJobs(db, uid)
}

// Every job and its kept originals go — a purge, another account in the same folder (delivery-worker.ts, both lists).
export function forgetForwardJobs(db: Database.Database): void {
  db.exec('DELETE FROM forward_jobs; DELETE FROM forward_job_parts;')
}
// 0.241.63 and before do not know these tables: a sign-out in one put back empties the rest, a forward's receipt with it, and the job stays. Every job is
// written with its receipt, so one without it was let go by that sign-out, and is not sent.
export function forgetForwardJobsSignedOut(db: Database.Database): void {
  db.exec('DELETE FROM forward_jobs WHERE operation_id NOT IN (SELECT operation_id FROM forward_receipts); DELETE FROM forward_job_parts WHERE operation_id NOT IN (SELECT operation_id FROM forward_jobs);')
}

// Feeds every job, oldest first, as far as the queue lets it; returns how many copies went in.
export function feedForwardJobs(db: Database.Database, uid: string): number {
  return db.transaction(() => {
    const jobs = db.prepare('SELECT operation_id,content,targets,next FROM forward_jobs ORDER BY created_at, rowid').all() as { operation_id: string; content: string; targets: string; next: number }[]
    if (!jobs.length) return 0
    const count = (sql: string): number => (db.prepare(sql).get() as { n: number }).n
    let total = count('SELECT COUNT(*) AS n FROM intents WHERE wire IS NOT NULL')
    let waiting = count('SELECT COUNT(*) AS n FROM intents WHERE wire IS NOT NULL AND forward_operation_id IN (SELECT operation_id FROM forward_jobs)')
    // Every forward's copy that still holds its bytes counts, a job's done or not (its last copies stay after it goes):
    // uploading, its upload failed (waiting for the network, or to be tried again or let go), or uploaded and waiting to
    // be sent — its parts go only with 'finish' (delivery-worker.ts), or with its chat (prune, a left discussion).
    // Counted when a copy to upload first comes; a job of texts or shared copies never reads the uploads.
    let uploading: number | null = null
    const holding = (): number => uploading ??= count('SELECT COUNT(DISTINCT intent_id) AS n FROM upload_parts WHERE intent_id IN (SELECT id FROM intents WHERE wire IS NOT NULL AND forward_operation_id IS NOT NULL)')
    const insert = db.prepare("INSERT INTO intents(id,chat_id,wire,digest,created_at,state,forward_operation_id) VALUES(?,?,?,?,?,'queued',?)")
    const now = storageNow()
    let fed = 0
    for (const job of jobs) {
      const request = { id: job.operation_id, targets: JSON.parse(job.targets) as ForwardJobTarget[] }, content = JSON.parse(job.content) as ForwardJobContent
      const { starts, total: rows } = layout(content, request.targets)
      let next = job.next
      while (next < rows && waiting < forwardJobRoom && total < maxQueuedMessages) {
        const { wire, uploads, item } = copyAt(uid, request, content, next, starts)
        // A copy let go while it waited (dropForwardJobCopy, its id ''), or whose id is taken already, is not put in.
        const fresh = Boolean(wire.id) && !db.prepare('SELECT 1 FROM intents WHERE id=?').get(wire.id)
        // Step 4-b: one that uploads waits for its turn while two of the jobs' copies wait to upload; the job's later
        // copies wait behind it, so every chat's copies keep their order.
        if (fresh && uploads && holding() >= forwardJobUploads) break
        if (fresh && uploads) {
          const sources = db.prepare('SELECT part_index,source FROM forward_job_parts WHERE operation_id=? AND item_index=? ORDER BY part_index').all(job.operation_id, item) as { part_index: number; source: Buffer }[]
          if (sources.length !== uploads.length || sources.some((row, index) => row.part_index !== index)) throw new Error('Forward job original missing')
          db.prepare("INSERT INTO intents(id,chat_id,wire,digest,created_at,state,upload,source_digest,forward_operation_id) VALUES(?,?,?,?,?,'uploading',?,?,?)").run(wire.id, wire.chatId, JSON.stringify(wire), '', now, JSON.stringify(uploads[0]), forwardUploadDigest(wire as import('../../shared/model').MediaSendWire, uploads), job.operation_id)
          for (const [index, row] of sources.entries()) db.prepare('INSERT INTO upload_parts(intent_id,part_index,descriptor,source) VALUES(?,?,?,?)').run(wire.id, index, JSON.stringify(uploads[index]), row.source)
          total++; waiting++; uploading = holding() + 1; fed++
        } else if (fresh) { insert.run(wire.id, wire.chatId, JSON.stringify(wire), textDigest(wire), now, job.operation_id); total++; waiting++; fed++ }
        next++
      }
      if (next >= rows) dropJob(db, job.operation_id, content)
      else if (next !== job.next) db.prepare('UPDATE forward_jobs SET next=? WHERE operation_id=?').run(next, job.operation_id)
      if (waiting >= forwardJobRoom || total >= maxQueuedMessages) break
    }
    return fed
  })()
}

// Backlog #53 step 3: a room's copies still waiting in a job, for the room's window only (outbox publish) — the clock, after
// every real row (Telegram puts every chat's copy in its history at once and sends them as mtproto lets it). The drain never
// sees them, so one send's cost stays the queue's.
export const jobWaitingSequence = 2 ** 52
export function forwardJobWaiting(db: Database.Database, uid: string, chatId: string): StoredIntent[] {
  const jobs = db.prepare('SELECT operation_id,content,targets,next,created_at FROM forward_jobs ORDER BY created_at, rowid').all() as { operation_id: string; content: string; targets: string; next: number; created_at: number }[]
  const rows: StoredIntent[] = []
  for (const [order, job] of jobs.entries()) {
    const targets = JSON.parse(job.targets) as ForwardJobTarget[], content = JSON.parse(job.content) as ForwardJobContent
    const at = targets.findIndex(target => target.chatId === chatId)
    if (at < 0) continue
    const { starts, total } = layout(content, targets), end = at + 1 < starts.length ? starts[at + 1]! : total
    for (let index = Math.max(job.next, starts[at]!); index < end; index++) {
      const { wire, uploads } = copyAt(uid, { id: job.operation_id, targets }, content, index, starts)
      if (!wire.id) continue
      // A copy that will upload reads as the queue's own row does ('list': «사진 N장», or the file's name).
      const text = uploads ? uploads.length > 1 ? `사진 ${uploads.length}장` : uploads[0]!.name : wire.text
      rows.push({ sequence: jobWaitingSequence + order * 1_000_000 + index, id: wire.id, chatId, wire, text, createdAt: job.created_at, state: 'queued', reason: '',
        forwarded: forwardHeaderShown(wire, job.operation_id), forwardOperationId: job.operation_id, jobWaiting: true })
    }
  }
  return rows
}
// «취소» on a copy still waiting in its job: its id becomes '' (the job's next copies keep their places), and a job left
// with nothing to send goes. A copy in the queue already is cancelled there (outbox discard → finish).
export function dropForwardJobCopy(db: Database.Database, chatId: string, id: string): boolean {
  return db.transaction(() => {
    for (const job of db.prepare('SELECT operation_id,content,targets,next FROM forward_jobs').all() as { operation_id: string; content: string; targets: string; next: number }[]) {
      const targets = JSON.parse(job.targets) as ForwardJobTarget[], content = JSON.parse(job.content) as ForwardJobContent, { starts } = layout(content, targets)
      const at = targets.findIndex(target => target.chatId === chatId)
      const slot = at < 0 ? -1 : targets[at]!.messageIds.indexOf(id)
      if (slot < 0 || starts[at]! + slot < job.next) continue
      targets[at]!.messageIds[slot] = ''
      const left = targets.some((target, index) => target.messageIds.some((own, place) => own && starts[index]! + place >= job.next))
      if (left) db.prepare('UPDATE forward_jobs SET targets=? WHERE operation_id=?').run(JSON.stringify(targets), job.operation_id)
      else dropJob(db, job.operation_id, content)
      return true
    }
    return false
  })()
}

// Release security pass 12-01 (review 20:3x C ⓔ): a job runs for hours or days, so its originals are read again as it goes
// (outbox.ts forwardOriginGone). A media job's are its items' sources; a text job's or a post's copies', what it was written
// with (origin) — none for a job written before.
function jobOrigins(content: ForwardJobContent): ForwardWireSource[] {
  const all = content.kind === 'media' ? content.items.map(item => forwardWireSource(item.source)) : content.origin ?? []
  return all.filter((origin, index) => all.findIndex(other => other.kind === origin.kind && other.roomId === origin.roomId && other.messageId === origin.messageId) === index)
}
export function forwardJobOrigins(db: Database.Database): ForwardJobOrigins[] {
  return (db.prepare('SELECT operation_id,content,next FROM forward_jobs ORDER BY created_at, rowid').all() as { operation_id: string; content: string; next: number }[])
    .map(job => ({ id: job.operation_id, next: job.next, origins: jobOrigins(JSON.parse(job.content) as ForwardJobContent) }))
}
// An original gone: what is left of the job is not put in, and its copies waiting to be sent fail with the reason — as a
// forward's request names its originals and fails when one is gone (tdesktop forwardMessages, MESSAGE_ID_INVALID). A copy
// already uploading or sent goes its way.
export function stopForwardJob(db: Database.Database, id: string, reason: string): boolean {
  return db.transaction(() => {
    const job = db.prepare('SELECT content FROM forward_jobs WHERE operation_id=?').get(id) as { content: string } | undefined
    if (!job) return false
    dropJob(db, id, JSON.parse(job.content) as ForwardJobContent)
    db.prepare("UPDATE intents SET state='failed', reason=? WHERE forward_operation_id=? AND wire IS NOT NULL AND state='queued'").run(reason, id)
    return true
  })()
}

export function executeForwardJob(db: Database.Database, uid: string, command: ForwardJobCommand): unknown {
  if (command.kind === 'forward-job-origins') return forwardJobOrigins(db)
  if (command.kind === 'forward-job-stop') return stopForwardJob(db, identifier(command.id), /^[A-Z][A-Z_]{1,40}$/.test(command.reason) ? command.reason : 'FORWARD_SOURCE_GONE')
  if (command.kind === 'feed-forward-jobs') return feedForwardJobs(db, uid)
  if (command.kind === 'forward-job-waiting') return forwardJobWaiting(db, uid, identifier(command.chatId))
  if (command.kind === 'forward-job-drop') return dropForwardJobCopy(db, identifier(command.chatId), identifier(command.id))
  const request = jobRequest(command.request), requestDigest = hash({ uid, request })
  return db.transaction(() => {
    const old = db.prepare('SELECT request_digest,content_digest FROM forward_receipts WHERE operation_id=?').get(request.id) as { request_digest: string; content_digest: string } | undefined
    if (old && old.request_digest !== requestDigest) throw conflict()
    if (command.kind === 'forward-job-known') return Boolean(old)
    const content = jobContent(command.content, request), contentDigest = hash(content)
    if (old) { if (old.content_digest !== contentDigest) throw conflict(); return }
    for (const target of request.targets) for (const id of target.messageIds) if (db.prepare('SELECT 1 FROM intents WHERE id=?').get(id)) throw conflict()
    db.prepare('INSERT INTO forward_receipts(operation_id,request_digest,content_digest) VALUES(?,?,?)').run(request.id, requestDigest, contentDigest)
    db.prepare('INSERT INTO forward_jobs(operation_id,content,targets,next,created_at) VALUES(?,?,?,0,?)').run(request.id, JSON.stringify(content), JSON.stringify(request.targets), storageNow())
    feedForwardJobs(db, uid)
  })()
}
