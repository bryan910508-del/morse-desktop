import { identifier, object } from './validation'
import { comparePosition, type MessagePosition } from './model'
import { tr } from './i18n'
import type { NoteFolder, TrashedNote } from './note-changes'
export interface SpaceNoteRow { id: string; version: string; title: string; preview: string; updated: MessagePosition; created: MessagePosition | null; pinned: boolean | null; folderId: string | null }
export interface SpaceNoteDetail extends SpaceNoteRow { body: string }
// rest: whether notes older than the rows shown are still to come (or could not be read), or these are all.
export interface SpaceNotesSnapshot { revision: string | null; requestId: string | null; status: 'idle' | 'loading' | 'ready' | 'error'; message: string; rest: 'none' | 'loading' | 'failed'; rows: SpaceNoteRow[]; shelf: boolean; folders: NoteFolder[]; trash: { status: 'loading' | 'ready' | 'error'; rows: TrashedNote[] } | null; selected: SpaceNoteDetail | null }
// B503: what the chat list's notes row shows and sorts by once unpinned — the first note in the notes' own order
// (pinned first, then newest; iOS SpaceNote.sortedForDisplay → MorseNotesListPreview.update), or nothing.
export interface NotesListPreview { updated: MessagePosition; line: string }
export function notesListPreview(notes: readonly Pick<SpaceNoteRow, 'title' | 'preview' | 'updated' | 'pinned'>[]): NotesListPreview | null {
  const first = [...notes].sort((a, b) => Number(b.pinned === true) - Number(a.pinned === true) || comparePosition(b.updated, a.updated))[0]
  return first ? { updated: { ...first.updated }, line: first.title || first.preview } : null
}
export interface SpaceNoteSelection { requestId: string; noteId: string | null; version: string | null }
export function spaceNoteSelection(raw: unknown): SpaceNoteSelection {
  const v = object(raw)
  if (Object.keys(v).some(k => !['requestId', 'noteId', 'version'].includes(k))) throw new Error(tr('현재 노트 목록에서 다시 선택해 주세요.'))
  const requestId = identifier(v.requestId)
  if (v.noteId === null && v.version === null) return { requestId, noteId: null, version: null }
  if (typeof v.version !== 'string' || !/^\d{1,12}:\d{1,9}$/.test(v.version)) throw new Error(tr('현재 노트 버전을 다시 확인해 주세요.'))
  return { requestId, noteId: identifier(v.noteId), version: v.version }
}
