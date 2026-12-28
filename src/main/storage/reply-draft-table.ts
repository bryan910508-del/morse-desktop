import type Database from 'better-sqlite3-multiple-ciphers'
import type { ReplyBinding } from '../../shared/reply-draft'
import { draftText, identifier } from '../../shared/validation'

export type ReplyDraftCommand =
  | { kind: 'reply-draft'; chatId: string }
  | { kind: 'reply-select'; chatId: string; selection: ReplyBinding }
  | { kind: 'reply-clear'; chatId: string; selectionId: string }

export function storedReply(db: Database.Database, chatId: string): ReplyBinding | null {
  const row = db.prepare('SELECT selection_id,message_id FROM reply_drafts WHERE chat_id=?').get(identifier(chatId)) as
    { selection_id: string; message_id: string } | undefined
  return row ? { selectionId: identifier(row.selection_id), messageId: identifier(row.message_id) } : null
}
export function requireReply(db: Database.Database, chatId: string, expected: ReplyBinding | null, replyToId?: string): void {
  const current = storedReply(db, chatId)
  if ((current?.selectionId ?? null) !== (expected?.selectionId ?? null) || (current?.messageId ?? null) !== (expected?.messageId ?? null) ||
    (current?.messageId ?? undefined) !== replyToId) throw Object.assign(new Error('Reply draft changed'), { deliveryCode: 'conflict' })
}
// #315: a draft answers a message too — a reply changed here makes the draft newer than what it last matched, as its words do.
function replyEdited(db: Database.Database, chatId: string): void {
  db.prepare("UPDATE local_drafts SET edited_at=? WHERE chat_id=? AND text<>''").run(Date.now(), chatId)
}
// B530: a draft with the cloud copy it last matched and when it was typed here.
export interface StoredDraft { text: string; synced: string | null; editedAt: number | null; replyTo: string | null; syncedReply: string | null }
export function draftSync(db: Database.Database, chatId: string): StoredDraft {
  const row = db.prepare('SELECT text,synced,edited_at,synced_reply FROM local_drafts WHERE chat_id=?').get(identifier(chatId)) as
    { text: string; synced: string | null; edited_at: number | null; synced_reply: string | null } | undefined
  return { text: row?.text ?? '', synced: row?.synced ?? null, editedAt: row?.edited_at ?? null, replyTo: storedReply(db, chatId)?.messageId ?? null, syncedReply: row?.synced_reply ?? null }
}
const replyId = (value: string | null): string | null => value === null ? null : identifier(value)
export function draftSynced(db: Database.Database, chatId: string, synced: string, replyTo: string | null): void {
  db.prepare("INSERT INTO local_drafts(chat_id,text,synced,synced_reply) VALUES(?,'',?,?) ON CONFLICT(chat_id) DO UPDATE SET synced=excluded.synced,synced_reply=excluded.synced_reply")
    .run(identifier(chatId), draftText(synced), replyId(replyTo))
}
// Another device's copy taken as this device's draft, words and reply: it matches the cloud copy now.
export function adoptDraft(db: Database.Database, chatId: string, text: string, replyTo: string | null, selectionId: string): void {
  db.transaction(() => {
    db.prepare('INSERT INTO local_drafts(chat_id,text,synced,synced_reply) VALUES(?,?,?,?) ON CONFLICT(chat_id) DO UPDATE SET text=excluded.text,synced=excluded.synced,synced_reply=excluded.synced_reply')
      .run(identifier(chatId), draftText(text), draftText(text), replyId(replyTo))
    if (replyTo === null) db.prepare('DELETE FROM reply_drafts WHERE chat_id=?').run(chatId)
    else if (storedReply(db, chatId)?.messageId !== replyTo) db.prepare(`INSERT INTO reply_drafts(chat_id,selection_id,message_id) VALUES(?,?,?)
      ON CONFLICT(chat_id) DO UPDATE SET selection_id=excluded.selection_id,message_id=excluded.message_id`).run(chatId, identifier(selectionId), identifier(replyTo))
  })()
}
export function executeReplyDraft(db: Database.Database, command: ReplyDraftCommand): unknown {
  const chatId = identifier(command.chatId)
  switch (command.kind) {
    case 'reply-draft': return storedReply(db, chatId)
    case 'reply-select':
      if (storedReply(db, chatId)?.messageId !== command.selection.messageId) replyEdited(db, chatId)
      db.prepare(`INSERT INTO reply_drafts(chat_id,selection_id,message_id) VALUES(?,?,?)
        ON CONFLICT(chat_id) DO UPDATE SET selection_id=excluded.selection_id,message_id=excluded.message_id`)
        .run(chatId, identifier(command.selection.selectionId), identifier(command.selection.messageId)); return null
    case 'reply-clear': {
      const cleared = db.prepare('DELETE FROM reply_drafts WHERE chat_id=? AND selection_id=?').run(chatId, identifier(command.selectionId)).changes === 1
      if (cleared) replyEdited(db, chatId)
      return cleared
    }
  }
}
