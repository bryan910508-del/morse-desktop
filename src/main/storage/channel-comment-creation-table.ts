import type Database from 'better-sqlite3-multiple-ciphers'
import { sameCommentReply, commentReplyTarget } from '../../shared/channel-comment-drafts'
import { randomUUID } from 'node:crypto'
import { commentCreationRequest, waitingCommentLimit, type CommentCreationRequest, type CommentCreationState, type PendingCommentCreation } from '../../shared/channel-comment-creation'
import { backgroundPhotoId } from '../../shared/chat-background'
// #363: several comments wait here at once, in the order they were written (rowid). A row with a payload is one that waits, or one the server refused, whose
// words stay until the person takes them back, sends them again or deletes it; a comment that is over keeps its id alone, so it is never written twice.
export type CommentCreationCommand = { kind: 'comment-creation-list' } | { kind: 'comment-creation-prepare'; request: CommentCreationRequest } | { kind: 'comment-creation-state'; id: string; expected: CommentCreationState; state: CommentCreationState | 'dismissed' } |
  { kind: 'comment-creation-rebase'; id: string; expected: 'prepared' | 'submitted'; request: CommentCreationRequest }
const conflict = (): never => { throw Object.assign(new Error('Comment creation record or saved draft changed'), { deliveryCode: 'conflict' }) }
const capacity = (): never => { throw Object.assign(new Error('Comment creation capacity'), { deliveryCode: 'capacity' }) }
interface Row { id: string; payload: string; state: CommentCreationState }
function decode(row: Row): PendingCommentCreation {
  if (!['prepared', 'submitted', 'confirmed', 'rejected'].includes(row.state) || row.payload.length > 30000) return conflict()
  const request = commentCreationRequest(JSON.parse(row.payload))
  if (request.id !== row.id) return conflict()
  return { ...request, state: row.state }
}
export function waitingCommentCreations(db: Database.Database): PendingCommentCreation[] {
  return (db.prepare('SELECT id,payload,state FROM channel_comment_creations WHERE payload IS NOT NULL ORDER BY rowid').all() as Row[]).map(decode)
}
function creation(db: Database.Database, id: string): PendingCommentCreation | null {
  const row = db.prepare('SELECT id,payload,state FROM channel_comment_creations WHERE id=? AND payload IS NOT NULL').get(id) as Row | undefined
  return row ? decode(row) : null
}
function requireDraft(db: Database.Database, request: CommentCreationRequest): void {
  const draft = db.prepare('SELECT text,revision,parent_id,parent_revision FROM channel_comment_drafts WHERE channel_id=? AND post_id=?').get(request.channelId, request.postId) as { text: string; revision: string; parent_id: string | null; parent_revision: string | null } | undefined
  const parent = draft && (draft.parent_id !== null || draft.parent_revision !== null) ? commentReplyTarget({ id: draft.parent_id, revision: draft.parent_revision }) : null
  if (!draft || draft.revision !== request.draftRevision || draft.text !== request.text || !sameCommentReply(parent, request.parent)) return conflict()
}
// What a comment says and answers is fixed when it is handed over; the post's count and revision, and the names it
// carries, may be brought up to date before it goes again.
const content = (request: CommentCreationRequest): string => JSON.stringify([request.id, request.channelId, request.postId, request.surface ?? null, request.draftRevision, request.text, request.parent ?? null, request.authorId])
const next: Record<CommentCreationState, readonly string[]> = {
  prepared: ['submitted', 'rejected'],        // rejected: its post refused it before it was sent
  submitted: ['confirmed', 'rejected', 'prepared'], // prepared: the attempt never left, or the server has been seen not to have the comment
  rejected: ['prepared'],                     // the person sends it again
  confirmed: []
}
export function executeCommentCreation(db: Database.Database, command: CommentCreationCommand, uid: string): PendingCommentCreation[] | PendingCommentCreation | null {
  if (command.kind === 'comment-creation-list') return waitingCommentCreations(db)
  return db.transaction(() => {
    if (command.kind === 'comment-creation-prepare') {
      const request = commentCreationRequest(command.request)
      if (request.authorId !== uid) return conflict()
      const count = (where: string): number => (db.prepare(`SELECT COUNT(*) AS n FROM channel_comment_creations${where}`).get() as { n: number }).n
      if (db.prepare('SELECT 1 FROM channel_comment_creations WHERE id=?').get(request.id)) return conflict()
      // One the server refused waits for the person, not for the line, and may be where they cannot go any more: it takes no place of another's.
      if (count('') >= 10000 || count(" WHERE payload IS NOT NULL AND state<>'rejected'") >= waitingCommentLimit) return capacity()
      requireDraft(db, request)
      db.prepare("INSERT INTO channel_comment_creations(id,payload,state) VALUES(?,?,'prepared')").run(request.id, JSON.stringify(request))
      // The comment now holds its words; the post's draft is free for the next one at once.
      db.prepare('UPDATE channel_comment_drafts SET text=?,revision=?,parent_id=NULL,parent_revision=NULL WHERE channel_id=? AND post_id=?').run('', randomUUID(), request.channelId, request.postId)
      return creation(db, request.id)
    }
    backgroundPhotoId(command.id)
    const current = creation(db, command.id)
    if (!current || current.state !== command.expected || current.authorId !== uid) return conflict()
    if (command.kind === 'comment-creation-rebase') {
      // Before it goes again: the same comment under the same id, against the post as it is now.
      const request = commentCreationRequest(command.request)
      if (request.id !== command.id || content(request) !== content(current)) return conflict()
      db.prepare("UPDATE channel_comment_creations SET state='prepared',payload=? WHERE id=?").run(JSON.stringify(request), command.id)
    } else {
      if (command.state !== 'dismissed' && !next[current.state].includes(command.state)) return conflict()
      const over = command.state === 'dismissed' || command.state === 'confirmed'
      db.prepare('UPDATE channel_comment_creations SET state=?,payload=CASE WHEN ? THEN NULL ELSE payload END WHERE id=?').run(command.state, over ? 1 : 0, command.id)
    }
    return creation(db, command.id)
  })()
}
