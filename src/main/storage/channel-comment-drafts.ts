import { randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3-multiple-ciphers'
import { commentDraftParent, commentReplyTarget, sameCommentReply, type CommentDraftParent, commentDraftTarget, commentDraftText, commentDraftWrite, type CommentDraftRecord, type CommentDraftTarget, type CommentDraftWrite } from '../../shared/channel-comment-drafts'
import { backgroundPhotoId } from '../../shared/chat-background'
export type CommentDraftCommand = { kind: 'comment-draft-list' } | { kind: 'comment-draft-read'; target: CommentDraftTarget } | { kind: 'comment-draft-write'; request: CommentDraftWrite } | { kind: 'comment-draft-parent'; request: CommentDraftParent }
const conflict = (): never => { throw Object.assign(new Error('Comment draft changed'), { deliveryCode: 'conflict' }) }
const capacity = (): never => { throw Object.assign(new Error('Comment draft capacity'), { deliveryCode: 'capacity' }) }
function read(db: Database.Database, target: CommentDraftTarget): CommentDraftRecord {
  const row = db.prepare('SELECT text,revision,parent_id,parent_revision FROM channel_comment_drafts WHERE channel_id=? AND post_id=?').get(target.channelId, target.postId) as { text: string; revision: string; parent_id: string | null; parent_revision: string | null } | undefined
  const parent = row && (row.parent_id !== null || row.parent_revision !== null) ? commentReplyTarget({ id: row.parent_id, revision: row.parent_revision }) : null
  return { ...target, parent, text: row ? commentDraftText(row.text) : '', revision: row ? backgroundPhotoId(row.revision) : null }
}
// #1146: drafts let go — all of them («쓰다 만 글 모두 지우기»), those of a channel that was left or deleted, or a deleted post's. Emptied under a
// new version, not taken out: a field that was open cannot write its words back as if nothing had happened.
export function blankCommentDrafts(db: Database.Database, channelId?: string, postId?: string): void {
  const rows = db.prepare("SELECT channel_id,post_id FROM channel_comment_drafts WHERE (text<>'' OR parent_id IS NOT NULL)").all() as { channel_id: string; post_id: string }[]
  const blank = db.prepare("UPDATE channel_comment_drafts SET text='',revision=?,parent_id=NULL,parent_revision=NULL WHERE channel_id=? AND post_id=?")
  for (const row of rows) if ((channelId === undefined || row.channel_id === channelId) && (postId === undefined || row.post_id === postId)) blank.run(randomUUID(), row.channel_id, row.post_id)
}
// #1146: the channels this account subscribes to, as last listed whole. One that was there and is not now was left on another device or deleted: what was
// written under it goes. One never listed keeps its words — a public channel's posts are answered without a subscription.
export const listedChannelsTable = 'CREATE TABLE IF NOT EXISTS listed_channels (channel_id TEXT PRIMARY KEY)'
export function channelsListed(db: Database.Database, ids: readonly string[]): string[] {
  const now = new Set(ids), gone = (db.prepare('SELECT channel_id FROM listed_channels').all() as { channel_id: string }[]).map(row => row.channel_id).filter(id => !now.has(id))
  db.exec('DELETE FROM listed_channels')
  const keep = db.prepare('INSERT INTO listed_channels(channel_id) VALUES(?)')
  for (const id of now) keep.run(id)
  return gone
}
const keptDrafts = 100
export function executeCommentDraft(db: Database.Database, command: CommentDraftCommand): CommentDraftRecord | CommentDraftRecord[] {
  if (command.kind === 'comment-draft-read') return read(db, commentDraftTarget(command.target))
  if (command.kind === 'comment-draft-list') {
    const rows = db.prepare("SELECT channel_id,post_id FROM channel_comment_drafts WHERE (text<>'' OR parent_id IS NOT NULL) ORDER BY channel_id,post_id LIMIT 101").all() as { channel_id: string; post_id: string }[]
    if (rows.length > 100) return capacity()
    return rows.map(row => read(db, commentDraftTarget({ channelId: row.channel_id, postId: row.post_id })))
  }
  return db.transaction(() => {
    const request = command.kind === 'comment-draft-parent' ? commentDraftParent(command.request) : commentDraftWrite(command.request), target = { channelId: request.channelId, postId: request.postId }, current = read(db, target)
    // A comment on its way holds its own words (channel-comment-creation-table.ts), so the draft stays open for the next.
    const parent = 'parent' in request ? request.parent : current.parent, text = 'text' in request ? request.text : current.text
    if (current.revision === request.revision) { if (current.text === text && sameCommentReply(current.parent, parent)) return current; return conflict() }
    if (current.revision !== request.expected || db.prepare('SELECT 1 FROM channel_comment_drafts WHERE revision=?').get(request.revision)) return conflict()
    if (!current.revision && (db.prepare('SELECT COUNT(*) AS n FROM channel_comment_drafts').get() as { n: number }).n >= 10000) return capacity()
    if ((text || parent) && !current.text && !current.parent && (db.prepare("SELECT COUNT(*) AS n FROM channel_comment_drafts WHERE (text<>'' OR parent_id IS NOT NULL)").get() as { n: number }).n >= keptDrafts) {
      // The one untouched the longest makes room (#1146, as on the phones): a full list would refuse the words being typed now.
      const oldest = db.prepare("SELECT channel_id,post_id FROM channel_comment_drafts WHERE (text<>'' OR parent_id IS NOT NULL) ORDER BY rowid LIMIT 1").get() as { channel_id: string; post_id: string }
      blankCommentDrafts(db, oldest.channel_id, oldest.post_id)
    }
    // Empty drafts retain a version, so an old "absent" writer cannot overwrite after clearing.
    // Put in anew each time, so the row numbers say which was touched last.
    db.prepare('INSERT OR REPLACE INTO channel_comment_drafts(channel_id,post_id,text,revision,parent_id,parent_revision) VALUES(?,?,?,?,?,?)').run(target.channelId, target.postId, text, request.revision, parent?.id ?? null, parent?.revision ?? null)
    return read(db, target)
  })()
}
