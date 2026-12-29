import { backgroundPhotoId } from './chat-background'
import { noteEditDraft, type NoteEditDraft } from './space-note-edit-drafts'
import { identifier, object } from './validation'
import { tr } from './i18n'
// #360 (contracts/360-note-autosave.md): one save of a note's title and text, as it is sent. prepared: wanted, not sent yet; submitted: sent,
// its answer not known.
export interface NoteTextSaveRequest { id: string; ownerId: string; noteId: string; draft: NoteEditDraft }
export interface PendingNoteTextSave extends NoteTextSaveRequest { state: 'prepared' | 'submitted' }
// How a save ended. changed: the note was written elsewhere meanwhile, nothing was covered. missing: it is gone, and no word was left to keep. failed:
// the server refuses it.
// waiting: not now — it goes by itself when the network is back. base: what the server holds after «saved», and what the
// device knows it to hold for «unchanged».
export type NoteSaveOutcome = 'saved' | 'unchanged' | 'changed' | 'missing' | 'failed' | 'waiting'
// noteId: the note was deleted elsewhere, and the words are a new note under this id (contracts/1148-notes-like-memo.md §7-2).
export interface NoteSaveResult { outcome: NoteSaveOutcome; base: NoteBase | null; noteId?: string }
export function noteTextSaveRequest(raw: unknown): NoteTextSaveRequest {
  const v = object(raw), draft = noteEditDraft(v.draft)
  // draftRevision: in what 0.241.63 – 65 kept.
  if (Object.keys(v).some(k => !['id', 'ownerId', 'noteId', 'draft', 'draftRevision'].includes(k)) || !noteDraftDirty(draft)) throw new Error(tr('현재 계정의 노트 저장 내용을 확인해 주세요.'))
  return { id: backgroundPhotoId(v.id), ownerId: identifier(v.ownerId), noteId: identifier(v.noteId), draft }
}
export const noteDraftDirty = (draft: NoteEditDraft): boolean => draft.title !== draft.baseTitle || draft.body !== draft.baseBody
export interface NoteText { title: string; body: string }
// The note as the server is known to have held it at `version`.
export interface NoteBase extends NoteText { version: string }
export const sameNoteText = (a: NoteText, b: NoteText): boolean => a.title === b.title && a.body === b.body
// Versions are the server's save times, «seconds:nanos».
export const laterNote = (a: string, b: string): boolean => { const [as = 0, an = 0] = a.split(':').map(Number), [bs = 0, bn = 0] = b.split(':').map(Number); return as !== bs ? as > bs : an > bn }
// The note came in while its editor is open. base: the newest the server is known to have held, its version with it; mine: what the editor shows.
// none: nothing new (an older version arriving late, a pin). same: it holds what I have. show: nothing of mine is unsaved, so the new text takes its
// place, as another device's draft does. ask: both were written — the person chooses.
export function incomingNote(now: NoteBase, base: NoteBase, mine: NoteText): 'none' | 'same' | 'show' | 'ask' {
  if (!laterNote(now.version, base.version)) return 'none'
  if (sameNoteText(now, mine)) return 'same'
  if (sameNoteText(now, base)) return 'none'
  return sameNoteText(mine, base) ? 'show' : 'ask'
}
