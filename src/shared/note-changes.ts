import { identifier, object } from './validation'
import { notePreview } from './notes-markdown'
import { noteEditDraft, type NoteEditDraft } from './space-note-edit-drafts'
import type { SpaceNoteRow } from './space-notes'
import { tr } from './i18n'

// #1148 (contracts/1148-notes-like-memo.md §3 · §4 · §7): what is done to the notes and their folders beside writing — kept on this device and sent in its order.
export interface NoteFolder { id: string; name: string; order: number }
// A deleted note, for thirty days. deletedAt: ms, null while the server has not said.
export interface TrashedNote extends SpaceNoteRow { deletedAt: number | null }
// id: the note's name where its own is taken — by an older copy among the deleted ones, or for words the server never had. draft, sent: words of mine
// the server may not have, unsaved and on their way: they go along (storage/note-change-table.ts puts them here).
// seen: what the note said when it was deleted for good (`gone`): other words, written elsewhere since, are not deleted with it.
export interface NoteToTrash { noteId: string; id: string; draft?: NoteEditDraft; sent?: { title: string; body: string }; seen?: { title: string; body: string } }
export type NoteChange = { kind: 'folder-make'; folder: NoteFolder } | { kind: 'folder-name'; folderId: string; name: string }
  | { kind: 'move'; noteId: string; folderId: string | null }
  // With a folder: the folder goes too, and every note in it.
  // gone: not kept among the deleted ones — while note_shelf is off, once it was asked.
  | { kind: 'trash'; notes: NoteToTrash[]; folderId: string | null; gone?: true }
  // row: the note as «최근 삭제된 노트» showed it: it stands among the notes until the server has put it back, also once that page is closed.
  | { kind: 'restore'; noteId: string; id: string; row?: SpaceNoteRow } | { kind: 'purge'; noteIds: string[] }
export interface NotesState { rows: SpaceNoteRow[]; folders: NoteFolder[]; trash: TrashedNote[] }

export const noteTrashDays = 30
export const noteTrashLeft = (deletedAt: number | null, now: number): number => deletedAt === null ? noteTrashDays : Math.ceil((deletedAt - now) / 86_400_000) + noteTrashDays
// Counted in code points on every app (notes-format §5); the server's own bound is wider.
export const noteFolderNameLimit = 60
// Cut by the field at its limit, it does not end in half a character.
export const clampFolderName = (name: string): string => [...name].slice(0, noteFolderNameLimit).join('').replace(/[\ud800-\udbff]$/, '')
export const sortFolders = (folders: NoteFolder[]): NoteFolder[] => [...folders].sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : 1))

export function withNoteChange(state: NotesState, change: NoteChange): NotesState {
  if (change.kind === 'folder-make') return state.folders.some(folder => folder.id === change.folder.id) ? state : { ...state, folders: sortFolders([...state.folders, change.folder]) }
  if (change.kind === 'folder-name') return { ...state, folders: state.folders.map(folder => folder.id === change.folderId ? { ...folder, name: change.name } : folder) }
  if (change.kind === 'move') return { ...state, rows: state.rows.map(row => row.id === change.noteId ? { ...row, folderId: change.folderId } : row) }
  if (change.kind === 'trash') {
    const { folderId } = change, asked = new Map(change.notes.map(note => [note.noteId, note])), goes = (row: SpaceNoteRow): boolean => asked.has(row.id) || (folderId !== null && row.folderId === folderId)
    const gone = state.rows.filter(goes).map((row): TrashedNote => { const words = asked.get(row.id)?.draft; return { ...row, ...(words ? { title: words.title, preview: notePreview(words.body) } : {}), deletedAt: null } }), ids = new Set(gone.map(row => row.id))
    return { rows: state.rows.filter(row => !goes(row)), folders: folderId === null ? state.folders : state.folders.filter(folder => folder.id !== folderId), trash: change.gone ? state.trash : [...gone, ...state.trash.filter(row => !ids.has(row.id))] }
  }
  if (change.kind === 'purge') { const ids = new Set(change.noteIds); return { ...state, trash: state.trash.filter(row => !ids.has(row.id)) } }
  const back = state.trash.find(row => row.id === change.noteId)
  if (!back) {
    const { row } = change
    return !row || state.rows.some(item => item.id === row.id) ? state : { ...state, rows: [...state.rows, { ...row, folderId: state.folders.some(folder => folder.id === row.folderId) ? row.folderId : null }] }
  }
  const { deletedAt: _deletedAt, ...row } = back, trash = state.trash.filter(item => item !== back)
  // Its place taken by a note of the same id: it comes back under another, which the server's list brings.
  if (state.rows.some(item => item.id === row.id)) return { ...state, trash }
  return { ...state, rows: [...state.rows, { ...row, folderId: state.folders.some(folder => folder.id === row.folderId) ? row.folderId : null }], trash }
}
function folderName(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim() || [...raw.trim()].length > noteFolderNameLimit) throw new Error(tr('폴더 이름을 60자 안으로 써 주세요.'))
  return raw.trim()
}
const list = (raw: unknown): unknown[] => { if (!Array.isArray(raw) || raw.length > 5000) throw new Error('Invalid note change'); return raw }
// kept: as this device wrote it down, with the words that go along; the window sends none.
export function noteChange(raw: unknown, kept = false): NoteChange {
  const v = object(raw)
  if (v.kind === 'folder-make') {
    const folder = object(v.folder)
    if (typeof folder.order !== 'number' || !Number.isSafeInteger(folder.order)) throw new Error('Invalid note folder')
    return { kind: 'folder-make', folder: { id: identifier(folder.id), name: folderName(folder.name), order: folder.order } }
  }
  if (v.kind === 'folder-name') return { kind: 'folder-name', folderId: identifier(v.folderId), name: folderName(v.name) }
  if (v.kind === 'move') return { kind: 'move', noteId: identifier(v.noteId), folderId: v.folderId === null ? null : identifier(v.folderId) }
  if (v.kind === 'trash') return { kind: 'trash', folderId: v.folderId === null ? null : identifier(v.folderId), notes: list(v.notes).map(item => {
    const note = object(item), text = (raw: unknown): { title: string; body: string } => { const { title, body } = object(raw); if (typeof title !== 'string' || typeof body !== 'string') throw new Error('Invalid note change'); return { title, body } }
    return { noteId: identifier(note.noteId), id: identifier(note.id), ...(kept && note.draft !== undefined ? { draft: noteEditDraft(note.draft) } : {}), ...(kept && note.sent !== undefined ? { sent: text(note.sent) } : {}), ...(v.gone === true && note.seen !== undefined ? { seen: text(note.seen) } : {}) }
  }), ...(v.gone === true ? { gone: true as const } : {}) }
  if (v.kind === 'restore') return { kind: 'restore', noteId: identifier(v.noteId), id: identifier(v.id), ...(kept && v.row !== undefined ? { row: object(v.row) as unknown as SpaceNoteRow } : {}) }
  if (v.kind === 'purge') return { kind: 'purge', noteIds: list(v.noteIds).map(identifier) }
  throw new Error('Invalid note change')
}
