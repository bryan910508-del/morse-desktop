import type Database from 'better-sqlite3-multiple-ciphers'
import { randomUUID } from 'node:crypto'
import { noteDraftDirty, noteTextSaveRequest, type NoteBase, type PendingNoteTextSave } from '../../shared/space-note-text-save'
import { readNoteEditDraft } from './space-note-edit-drafts'
import { pendingNoteCreation } from './space-note-creation-table'
import type { NoteEditDraft } from '../../shared/space-note-edit-drafts'
import { backgroundPhotoId } from '../../shared/chat-background'
import { identifier } from '../../shared/validation'
// #360: the saves of the account's notes still open, one a note. A line is there from the moment a save is wanted — the first word typed — until it is
// known how it ended, and then it is gone. So words the app was killed over go at its next start, whether their note is opened or not, as on the phones.
export type NoteTextSaveCommand = { kind: 'note-text-save-open' } | { kind: 'note-text-save-begin'; id: string; noteId: string } | { kind: 'note-text-save-sent'; id: string }
  // saved: the server holds what this save sent, as `version`. moved: only the document's version changed (a pin), its text did not. dropped: it did not go.
  | { kind: 'note-text-save-end'; id: string; result: 'saved' | 'moved' | 'dropped'; version: string | null }
  // The note was deleted elsewhere: this save's words are a new note, under the save's own id, and what is typed here goes on in that one.
  | { kind: 'note-text-save-anew'; id: string; base: NoteBase }
  // The words are let go, or the note is: whatever its save had come to, it does not go again.
  | { kind: 'note-text-save-stop'; noteId: string }
const conflict = (): never => { throw Object.assign(new Error('Note text save or draft changed'), { deliveryCode: 'conflict' }) }
const open = "payload IS NOT NULL AND state IN ('prepared','submitted')"
function rows(db: Database.Database): PendingNoteTextSave[] {
  return (db.prepare(`SELECT id,payload,state FROM space_note_text_saves WHERE ${open} ORDER BY rowid`).all() as { id: string; payload: string; state: PendingNoteTextSave['state'] }[]).map(row => {
    const request = noteTextSaveRequest(JSON.parse(row.payload))
    return request.id === row.id ? { ...request, state: row.state } : conflict()
  })
}
export function pendingNoteTextSave(db: Database.Database, noteId: string): PendingNoteTextSave | null { return rows(db).find(row => row.noteId === noteId) ?? null }
const remove = (db: Database.Database, id: string): void => { db.prepare('DELETE FROM space_note_text_saves WHERE id=?').run(id) }
// What was typed is thrown away, or the note is: a save not sent yet goes with it.
export function dropUnsentNoteTextSave(db: Database.Database, noteId: string): void { const row = pendingNoteTextSave(db, noteId); if (row?.state === 'prepared') remove(db, row.id) }
// A draft was written: one that says something the server has not is wanted there, one gone back to what the note says is not. A line there is brought up
// to the words when its save begins.
export function wantNoteTextSave(db: Database.Database, ownerId: string, noteId: string, draft: NoteEditDraft | null): void {
  if (!draft || !noteDraftDirty(draft)) { dropUnsentNoteTextSave(db, noteId); return }
  if (pendingNoteTextSave(db, noteId)) return
  const id = randomUUID()
  db.prepare("INSERT INTO space_note_text_saves(id,payload,state) VALUES(?,?,'prepared')").run(id, JSON.stringify(noteTextSaveRequest({ id, ownerId, noteId, draft })))
}
// base: what the device knows the server to hold, where an edit is kept.
// making: the note itself is still on its way to the server; its words follow it.
export interface NoteTextSaveBegun { pending: PendingNoteTextSave | null; base: NoteBase | null; making?: true }
export function executeNoteTextSave(db: Database.Database, command: NoteTextSaveCommand, uid: string): string[] | NoteTextSaveBegun | null {
  return db.transaction(() => {
    if (command.kind === 'note-text-save-open') return rows(db).filter(row => row.ownerId === uid).map(row => row.noteId)
    if (command.kind === 'note-text-save-stop') {
      const row = pendingNoteTextSave(db, identifier(command.noteId))
      if (row && row.ownerId !== uid) return conflict()
      if (row) remove(db, row.id)
      return null
    }
    if (command.kind === 'note-text-save-begin') {
      const noteId = identifier(command.noteId)
      // What versions before #360 kept for each save they finished.
      db.prepare(`DELETE FROM space_note_text_saves WHERE NOT (${open})`).run()
      const current = pendingNoteTextSave(db, noteId)
      if (current && current.ownerId !== uid) return conflict()
      const draft = readNoteEditDraft(db, { noteId }).draft, base = draft ? { version: draft.baseVersion, title: draft.baseTitle, body: draft.baseBody } : null
      if (current?.state === 'submitted') return { pending: current, base }
      const made = pendingNoteCreation(db)
      if (made?.id === noteId && (made.state === 'prepared' || made.state === 'submitted')) return { pending: null, base, making: true as const }
      if (current) remove(db, current.id)
      if (!draft || !noteDraftDirty(draft)) return { pending: null, base }
      const request = noteTextSaveRequest({ id: command.id, ownerId: uid, noteId, draft }), payload = JSON.stringify(request)
      if (payload.length > 2000000) return conflict()
      db.prepare("INSERT INTO space_note_text_saves(id,payload,state) VALUES(?,?,'prepared')").run(request.id, payload)
      return { pending: { ...request, state: 'prepared' as const }, base }
    }
    const current = rows(db).find(row => row.id === backgroundPhotoId(command.id))
    if (!current || current.ownerId !== uid) return conflict()
    if (command.kind === 'note-text-save-sent') {
      if (current.state !== 'prepared') return conflict()
      db.prepare("UPDATE space_note_text_saves SET state='submitted' WHERE id=?").run(current.id)
      return null
    }
    if (command.kind === 'note-text-save-anew') {
      const { version, title, body } = command.base, draft = readNoteEditDraft(db, { noteId: current.noteId }).draft
      remove(db, current.id)
      if (!draft) return null
      const next = { ...draft, baseVersion: version, baseTitle: title, baseBody: body }
      db.prepare('UPDATE space_note_edit_drafts SET note_id=?,payload=? WHERE note_id=?').run(current.id, JSON.stringify(next), current.noteId)
      wantNoteTextSave(db, uid, current.id, next)
      return null
    }
    // What was typed since stays, on what the server holds now (#743). The revision stays too: the editor's next write is on it.
    const draft = readNoteEditDraft(db, { noteId: current.noteId }).draft
    if (command.result !== 'dropped' && command.version && draft && draft.baseVersion === current.draft.baseVersion) {
      const base = command.result === 'saved' ? { baseVersion: command.version, baseTitle: current.draft.title, baseBody: current.draft.body } : { baseVersion: command.version }
      const next = { ...draft, ...base }
      db.prepare('UPDATE space_note_edit_drafts SET payload=? WHERE note_id=?').run(JSON.stringify(next), current.noteId)
      remove(db, current.id); wantNoteTextSave(db, uid, current.noteId, next)
      return null
    }
    remove(db, current.id); return null
  })()
}
