import { pendingNoteRemoval } from './space-note-removal-table'
import type Database from 'better-sqlite3-multiple-ciphers'
import { randomUUID } from 'node:crypto'
import { noteTextSaveRequest, type NoteTextSaveRequest, type NoteTextSaveState, type PendingNoteTextSave } from '../../shared/space-note-text-save'
import { noteEditDraft } from '../../shared/space-note-edit-drafts'
import { backgroundPhotoId } from '../../shared/chat-background'
export type NoteTextSaveCommand = { kind: 'note-text-save-read' } | { kind: 'note-text-save-prepare'; request: NoteTextSaveRequest } | { kind: 'note-text-save-state'; id: string; expected: NoteTextSaveState; state: NoteTextSaveState | 'dismissed'; version?: string }
const conflict = (): never => { throw Object.assign(new Error('Note text save or draft changed'), { deliveryCode: 'conflict' }) }
export function pendingNoteTextSave(db: Database.Database): PendingNoteTextSave | null {
  const rows = db.prepare('SELECT id,payload,state FROM space_note_text_saves WHERE payload IS NOT NULL LIMIT 2').all() as { id: string; payload: string; state: NoteTextSaveState }[]
  if (rows.length > 1) return conflict()
  const row = rows[0]
  if (!row) return null
  if (!['prepared', 'submitted', 'confirmed', 'rejected'].includes(row.state) || row.payload.length > 2000000) return conflict()
  const request = noteTextSaveRequest(JSON.parse(row.payload))
  if (request.id !== row.id) return conflict()
  return { ...request, state: row.state }
}
function requireDraft(db: Database.Database, request: NoteTextSaveRequest): void {
  const row = db.prepare('SELECT payload,revision FROM space_note_edit_drafts WHERE note_id=?').get(request.noteId) as { payload: string | null; revision: string } | undefined
  if (!row?.payload || row.payload.length > 2000000 || row.revision !== request.draftRevision || JSON.stringify(noteEditDraft(JSON.parse(row.payload))) !== JSON.stringify(request.draft)) return conflict()
}
// #743: the note is saved, and the draft goes on from there: what was typed while the save was under way stays an edit of the saved note.
// One with nothing typed since is left as it is on the saved version, for the editor to put away when that version comes to it.
function settleDraft(db: Database.Database, saved: NoteTextSaveRequest, version: string | undefined): void {
  const row = db.prepare('SELECT payload FROM space_note_edit_drafts WHERE note_id=?').get(saved.noteId) as { payload: string | null } | undefined
  if (!row?.payload) return
  const now = noteEditDraft(JSON.parse(row.payload))
  if (now.baseVersion !== saved.draft.baseVersion) return
  const next = version ? noteEditDraft({ baseVersion: version, baseTitle: saved.draft.title, baseBody: saved.draft.body, title: now.title, body: now.body }) : null
  db.prepare('UPDATE space_note_edit_drafts SET payload=?,revision=? WHERE note_id=?').run(next && JSON.stringify(next), randomUUID(), saved.noteId)
}
export function executeNoteTextSave(db: Database.Database, command: NoteTextSaveCommand, uid: string): PendingNoteTextSave | null {
  if (command.kind === 'note-text-save-read') { const pending = pendingNoteTextSave(db); if (pending && pending.ownerId !== uid) return conflict(); return pending }
  return db.transaction(() => {
    const current = pendingNoteTextSave(db)
    if (command.kind === 'note-text-save-prepare') {
      const request = noteTextSaveRequest(command.request)
      if (request.ownerId !== uid || pendingNoteRemoval(db)?.noteId === request.noteId) return conflict()
      if (current) { const { state, ...previous } = current; if (state === 'prepared' && JSON.stringify(previous) === JSON.stringify(request)) return current; return conflict() }
      if (db.prepare('SELECT 1 FROM space_note_text_saves WHERE id=?').get(request.id)) return conflict()
      if ((db.prepare('SELECT COUNT(*) AS n FROM space_note_text_saves').get() as { n: number }).n >= 10000) throw Object.assign(new Error('Note text save capacity'), { deliveryCode: 'capacity' })
      requireDraft(db, request)
      const payload = JSON.stringify(request)
      if (payload.length > 2000000) return conflict()
      db.prepare("INSERT INTO space_note_text_saves(id,payload,state) VALUES(?,?,'prepared')").run(request.id, payload)
    } else {
      backgroundPhotoId(command.id)
      if (!current || current.id !== command.id || current.state !== command.expected || current.ownerId !== uid) return conflict()
      if (!(command.state === 'dismissed' || (current.state === 'prepared' && command.state === 'submitted') || (current.state === 'submitted' && ['confirmed', 'rejected'].includes(command.state)))) return conflict()
      if (command.state === 'submitted' && pendingNoteRemoval(db)?.noteId === current.noteId) return conflict()
      if (command.state === 'confirmed') settleDraft(db, current, command.version)
      db.prepare('UPDATE space_note_text_saves SET state=?,payload=CASE WHEN ? THEN NULL ELSE payload END WHERE id=?').run(command.state, command.state === 'dismissed' ? 1 : 0, command.id)
    }
    return pendingNoteTextSave(db)
  })()
}
