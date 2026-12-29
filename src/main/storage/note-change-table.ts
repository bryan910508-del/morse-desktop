import type Database from 'better-sqlite3-multiple-ciphers'
import { randomUUID } from 'node:crypto'
import { noteChange, type NoteChange } from '../../shared/note-changes'
import { noteDraftDirty } from '../../shared/space-note-text-save'
import { readNoteEditDraft } from './space-note-edit-drafts'
import { pendingNoteTextSave, wantNoteTextSave } from './space-note-text-save-table'

// #1148: what was done to the notes and their folders and the server has not taken yet (accounts/note-changes.ts), in the order it was done.
export type NoteChangeCommand = { kind: 'note-changes-read' } | { kind: 'note-change-add'; change: NoteChange } | { kind: 'note-change-over'; seq: number; refused: boolean }
export interface StoredNoteChange { seq: number; change: NoteChange }
export const noteChangeTable = 'CREATE TABLE IF NOT EXISTS note_changes (seq INTEGER PRIMARY KEY AUTOINCREMENT, change TEXT NOT NULL)'
const read = (text: string): NoteChange => noteChange(JSON.parse(text), true)

// A deleted note takes its unsaved words along: they leave the draft and its save, and are in what goes to the server.
function withWords(db: Database.Database, change: NoteChange): NoteChange {
  if (change.kind !== 'trash') return change
  return { ...change, notes: change.notes.map(note => {
    const draft = readNoteEditDraft(db, { noteId: note.noteId }).draft, save = pendingNoteTextSave(db, note.noteId)
    if (save) db.prepare('DELETE FROM space_note_text_saves WHERE id=?').run(save.id)
    if (draft) db.prepare('UPDATE space_note_edit_drafts SET payload=NULL,revision=? WHERE note_id=?').run(randomUUID(), note.noteId)
    return { ...note, ...(draft && noteDraftDirty(draft) ? { draft } : {}), ...(save?.state === 'submitted' ? { sent: { title: save.draft.title, body: save.draft.body } } : {}) }
  }) }
}
export function executeNoteChange(db: Database.Database, command: NoteChangeCommand, uid: string): StoredNoteChange[] | number | null {
  if (command.kind === 'note-changes-read') {
    // One that cannot be read is no change any more: it does not hold back the ones after it.
    return (db.prepare('SELECT seq, change FROM note_changes ORDER BY seq').all() as { seq: number; change: string }[]).flatMap(row => { try { return [{ seq: row.seq, change: read(row.change) }] } catch { return [] } })
  }
  return db.transaction(() => {
    if (command.kind === 'note-change-add') return Number(db.prepare('INSERT INTO note_changes(change) VALUES(?)').run(JSON.stringify(withWords(db, noteChange(command.change)))).lastInsertRowid)
    const row = command.refused ? db.prepare('SELECT change FROM note_changes WHERE seq = ?').get(command.seq) as { change: string } | undefined : undefined, change = row ? read(row.change) : null
    db.prepare('DELETE FROM note_changes WHERE seq = ?').run(command.seq)
    // Not deleted after all: its words are over it again, and go as they would have.
    if (change?.kind === 'trash') for (const { noteId, draft } of change.notes) {
      if (!draft || readNoteEditDraft(db, { noteId }).draft) continue
      db.prepare('INSERT INTO space_note_edit_drafts(note_id,payload,revision) VALUES(?,?,?) ON CONFLICT(note_id) DO UPDATE SET payload=excluded.payload,revision=excluded.revision').run(noteId, JSON.stringify(draft), randomUUID())
      wantNoteTextSave(db, uid, noteId, draft)
    }
    return null
  })()
}
