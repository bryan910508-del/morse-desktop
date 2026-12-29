import { noteEditRebaseRequest, rebasedNoteEditDraft, type NoteEditRebaseRequest } from '../../shared/space-note-edit-rebase'
import { dropUnsentNoteTextSave, pendingNoteTextSave, wantNoteTextSave } from './space-note-text-save-table'
import { laterNote, noteDraftDirty } from '../../shared/space-note-text-save'
import type Database from 'better-sqlite3-multiple-ciphers'
import { noteEditDraft, noteEditDraftCarry, noteEditDraftTarget, noteEditDraftWrite, unknownNoteVersion, type NoteEditDraft, type NoteEditDraftCarry, type NoteEditDraftTarget, type NoteEditDraftRecord, type NoteEditDraftRow, type NoteEditDraftWrite } from '../../shared/space-note-edit-drafts'
import { backgroundPhotoId } from '../../shared/chat-background'
export type NoteEditDraftCommand = { kind: 'note-edit-draft-carry'; request: NoteEditDraftCarry; revision: string } | { kind: 'note-edit-draft-rebase'; request: NoteEditRebaseRequest } | { kind: 'note-edit-draft-list' } | { kind: 'note-edit-draft-read'; target: NoteEditDraftTarget } | { kind: 'note-edit-draft-seed'; target: NoteEditDraftTarget; draft: NoteEditDraft; revision: string } | { kind: 'note-edit-draft-write'; request: NoteEditDraftWrite }
const conflict = (): never => { throw Object.assign(new Error('Note edit draft changed'), { deliveryCode: 'conflict' }) }
const capacity = (): never => { throw Object.assign(new Error('Note edit draft capacity'), { deliveryCode: 'capacity' }) }
export function readNoteEditDraft(db: Database.Database, target: NoteEditDraftTarget): NoteEditDraftRecord {
  const row = db.prepare('SELECT payload,revision FROM space_note_edit_drafts WHERE note_id=?').get(target.noteId) as { payload: string | null; revision: string } | undefined
  if (row?.payload && row.payload.length > 2000000) return conflict()
  return { ...target, revision: row ? backgroundPhotoId(row.revision) : null, draft: row && row.payload !== null ? noteEditDraft(JSON.parse(row.payload)) : null }
}
const read = readNoteEditDraft
export function executeNoteEditDraft(db: Database.Database, command: NoteEditDraftCommand, uid: string): NoteEditDraftRecord | NoteEditDraftRow[] {
  if (command.kind === 'note-edit-draft-read') return read(db, noteEditDraftTarget(command.target))
  if (command.kind === 'note-edit-draft-list') {
    const rows = db.prepare('SELECT note_id FROM space_note_edit_drafts WHERE payload IS NOT NULL ORDER BY note_id LIMIT 101').all() as { note_id: string }[]
    if (rows.length > 100) return capacity()
    return rows.map(row => { const value = read(db, noteEditDraftTarget({ noteId: row.note_id })); if (!value.draft || !value.revision) return conflict(); return { noteId: value.noteId, title: value.draft.title, preview: value.draft.body.slice(0, 160).replace(/\s+/g, ' '), revision: value.revision } })
  }
  return db.transaction(() => {
    if (command.kind === 'note-edit-draft-seed') {
      const target = noteEditDraftTarget(command.target), draft = noteEditDraft(command.draft), revision = backgroundPhotoId(command.revision), current = read(db, target)
      // Existing work and its original server version always win over a new seed. #360: one with nothing unsaved is no work, and gives way to a later note.
      // One with a save still open is work: words put back to what the note said, while what they were is on its way.
      if (current.draft && (noteDraftDirty(current.draft) || pendingNoteTextSave(db, target.noteId) || !laterNote(draft.baseVersion, current.draft.baseVersion))) return current
      if (draft.title !== draft.baseTitle || draft.body !== draft.baseBody || db.prepare('SELECT 1 FROM space_note_edit_drafts WHERE revision=?').get(revision)) return conflict()
      if (!current.revision && (db.prepare('SELECT COUNT(*) AS n FROM space_note_edit_drafts').get() as { n: number }).n >= 10000) return capacity()
      // A draft that says what its note said takes no place (#743 · #360: a save leaves one).
      db.prepare("UPDATE space_note_edit_drafts SET payload=NULL WHERE payload IS NOT NULL AND note_id<>? AND json_extract(payload,'$.title')=json_extract(payload,'$.baseTitle') AND json_extract(payload,'$.body')=json_extract(payload,'$.baseBody') AND note_id NOT IN (SELECT json_extract(payload,'$.noteId') FROM space_note_text_saves WHERE payload IS NOT NULL)").run(target.noteId)
      if ((db.prepare('SELECT COUNT(*) AS n FROM space_note_edit_drafts WHERE payload IS NOT NULL').get() as { n: number }).n >= 100) return capacity()
      db.prepare('INSERT INTO space_note_edit_drafts(note_id,payload,revision) VALUES(?,?,?) ON CONFLICT(note_id) DO UPDATE SET payload=excluded.payload,revision=excluded.revision').run(target.noteId, JSON.stringify(draft), revision)
      return read(db, target)
    }
    if (command.kind === 'note-edit-draft-carry') {
      const { noteId, base, words } = noteEditDraftCarry(command.request), revision = backgroundPhotoId(command.revision), current = read(db, { noteId })
      // Only of a note that is being made here, or was: one that never was would become a second one (accounts/space-note-text-save.ts).
      if (!current.revision && !db.prepare('SELECT 1 FROM space_note_creations WHERE id=?').get(noteId)) return conflict()
      const next: NoteEditDraft = { ...(current.draft ?? { baseVersion: unknownNoteVersion, baseTitle: base.title, baseBody: base.body }), title: words.title, body: words.body }
      if (!current.draft && !noteDraftDirty(next)) return current
      if (!current.draft && (db.prepare('SELECT COUNT(*) AS n FROM space_note_edit_drafts WHERE payload IS NOT NULL').get() as { n: number }).n >= 100) return capacity()
      db.prepare('INSERT INTO space_note_edit_drafts(note_id,payload,revision) VALUES(?,?,?) ON CONFLICT(note_id) DO UPDATE SET payload=excluded.payload,revision=excluded.revision').run(noteId, JSON.stringify(next), revision)
      wantNoteTextSave(db, uid, noteId, next)
      return read(db, { noteId })
    }
    if (command.kind === 'note-edit-draft-rebase') {
      const request = noteEditRebaseRequest(command.request), target = { noteId: request.noteId }, current = read(db, target), next = rebasedNoteEditDraft(request)
      dropUnsentNoteTextSave(db, target.noteId)
      if (pendingNoteTextSave(db, target.noteId)) return conflict()
      if (current.revision === request.revision) { if (JSON.stringify(current.draft) === JSON.stringify(next)) return current; return conflict() }
      if (current.revision !== request.draftRevision || !current.draft || JSON.stringify(current.draft) !== JSON.stringify(request.draft) || db.prepare('SELECT 1 FROM space_note_edit_drafts WHERE revision=?').get(request.revision)) return conflict()
      db.prepare('UPDATE space_note_edit_drafts SET payload=?,revision=? WHERE note_id=?').run(JSON.stringify(next), request.revision, target.noteId)
      wantNoteTextSave(db, uid, target.noteId, next)
      return read(db, target)
    }
    // #743: also while a save of this note is on its way; the save has its own copy of the words it sends. #360: it may have moved the base
    // meanwhile — the one kept here is the one that counts, the revision alone says whose words these are.
    const request = noteEditDraftWrite(command.request), target = { noteId: request.noteId }, current = read(db, target)
    if (current.revision === request.revision) { if (current.draft?.title === request.draft?.title && current.draft?.body === request.draft?.body) return current; return conflict() }
    if (current.revision !== request.expected || db.prepare('SELECT 1 FROM space_note_edit_drafts WHERE revision=?').get(request.revision)) return conflict()
    if (request.draft && !current.draft) return conflict()
    const next = request.draft && current.draft ? { ...current.draft, title: request.draft.title, body: request.draft.body } : null
    // A cleared draft leaves only its revision; restoring a base requires a current server selection.
    db.prepare('UPDATE space_note_edit_drafts SET payload=?,revision=? WHERE note_id=?').run(next && JSON.stringify(next), request.revision, target.noteId)
    wantNoteTextSave(db, uid, target.noteId, next)
    return read(db, target)
  })()
}
