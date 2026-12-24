import type Database from 'better-sqlite3-multiple-ciphers'
import { identifier } from '../../shared/validation'
import { fieldDraft, fieldDraftKind, type FieldDraft, type FieldDraftKind } from '../../shared/field-drafts'

export type FieldDraftCommand = { kind: 'field-draft-read'; field: FieldDraftKind; room: string } | { kind: 'field-draft-save'; field: FieldDraftKind; room: string; draft: FieldDraft | null }
export const fieldDraftTable = 'CREATE TABLE IF NOT EXISTS field_drafts (field TEXT NOT NULL, room TEXT NOT NULL, message_id TEXT NOT NULL, text TEXT NOT NULL, PRIMARY KEY(field, room))'

export function executeFieldDraft(db: Database.Database, command: FieldDraftCommand): FieldDraft | null {
  const field = fieldDraftKind(command.field), room = identifier(command.room)
  if (command.kind === 'field-draft-read') {
    const row = db.prepare('SELECT message_id,text FROM field_drafts WHERE field=? AND room=?').get(field, room) as { message_id: string; text: string } | undefined
    return row ? { messageId: row.message_id, text: row.text } : null
  }
  const draft = fieldDraft(command.draft)
  if (!draft) db.prepare('DELETE FROM field_drafts WHERE field=? AND room=?').run(field, room)
  else db.prepare('INSERT INTO field_drafts(field,room,message_id,text) VALUES(?,?,?,?) ON CONFLICT(field,room) DO UPDATE SET message_id=excluded.message_id,text=excluded.text').run(field, room, draft.messageId, draft.text)
  return null
}
// A chat that is no longer the account's takes its edit with it (delivery-worker prune).
export function pruneEditDrafts(db: Database.Database, allowed: ReadonlySet<string>): void {
  for (const { room } of db.prepare("SELECT room FROM field_drafts WHERE field='edit'").all() as { room: string }[]) if (!allowed.has(room)) db.prepare("DELETE FROM field_drafts WHERE field='edit' AND room=?").run(room)
}
