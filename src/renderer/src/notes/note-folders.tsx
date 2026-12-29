import { useSyncExternalStore, type ReactNode } from 'react'
import { Check, Folder, FolderPlus, FolderX, NotebookText, Pencil, Trash2 } from 'lucide-react'
import { clampFolderName, noteFolderNameLimit, type NoteFolder } from '../../../shared/note-changes'
import { showTextEditBox } from '../boxes/text-edit-box'
import { confirmBox } from '../ui/layers'
import { popupMenu, type MenuEntry } from '../ui/popup-menu'
import { changeNotes, noteChangeFailure, trashNotes } from './note-changes'
import { tr } from '../../../shared/i18n'

// #1148 (contracts/1148-notes-like-memo.md §3 · §4): which notes the list shows — all of them, one folder's, or the deleted ones. Kept while the app runs, for the account.
export interface NotesPlace { folderId: string | null; trash: boolean }
const all: NotesPlace = { folderId: null, trash: false }
let place = { accountUid: '', at: all }
const listeners = new Set<() => void>()
const subscribe = (listener: () => void): (() => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
export function showNotesPlace(accountUid: string, at: Partial<NotesPlace>): void { place = { accountUid, at: { ...all, ...at } }; for (const listener of [...listeners]) listener() }
export function useNotesPlace(accountUid: string): NotesPlace { const now = useSyncExternalStore(subscribe, () => place); return now.accountUid === accountUid ? now.at : all }

function nameBox(title: string, initial: string, save: (name: string) => Promise<boolean>): void {
  showTextEditBox({ title, label: tr('폴더 이름'), initial, maxLength: noteFolderNameLimit, clamp: clampFolderName, save: async value => ({ outcome: await save(value.trim()) ? 'saved' : 'rejected', message: noteChangeFailure('folder-make') }) })
}
export function newNoteFolder(accountUid: string, folders: readonly NoteFolder[], then: (folderId: string) => void): void {
  nameBox(tr('새 폴더'), '', async name => {
    const id = crypto.randomUUID(), made = await changeNotes(accountUid, { kind: 'folder-make', folder: { id, name, order: Math.max(-1, ...folders.map(folder => Math.trunc(folder.order))) + 1 } })
    if (made) then(id)
    return made
  })
}
const space = <span className="popup-menu-icon-space" aria-hidden />
async function deleteFolder(accountUid: string, folder: NoteFolder, noteIds: string[]): Promise<void> {
  if (!await confirmBox({ title: tr('폴더 삭제'), text: tr('‘{0}’ 폴더를 지울까요? 안에 있는 노트는 ‘최근 삭제된 노트’로 옮겨져요.', [folder.name]), confirm: tr('삭제'), danger: true })) return
  if (await trashNotes(accountUid, noteIds, folder.id)) showNotesPlace(accountUid, {})
}
// Under the list's title. noteIds: the notes of the folder shown.
export function notesPlaceMenu(accountUid: string, folders: readonly NoteFolder[], shown: NoteFolder | null, trash: boolean, noteIds: string[]): MenuEntry[] {
  const mark = (here: boolean, icon: ReactNode): ReactNode => here ? <Check size={18} /> : icon
  return [
    { label: tr('모든 노트'), icon: mark(!shown && !trash, <NotebookText size={18} />), onSelect: () => showNotesPlace(accountUid, {}) },
    ...folders.map(folder => ({ label: folder.name, icon: mark(folder.id === shown?.id, <Folder size={18} />), onSelect: () => showNotesPlace(accountUid, { folderId: folder.id }) })),
    { label: tr('최근 삭제된 노트'), icon: mark(trash, <Trash2 size={18} />), onSelect: () => showNotesPlace(accountUid, { trash: true }) },
    'separator',
    { label: tr('새 폴더'), icon: <FolderPlus size={18} />, onSelect: () => newNoteFolder(accountUid, folders, folderId => showNotesPlace(accountUid, { folderId })) },
    shown && { label: tr('폴더 이름 바꾸기'), icon: <Pencil size={18} />, onSelect: () => nameBox(tr('폴더 이름 바꾸기'), shown.name, name => changeNotes(accountUid, { kind: 'folder-name', folderId: shown.id, name })) },
    shown && { label: tr('폴더 삭제'), icon: <FolderX size={18} />, danger: true, onSelect: () => { void deleteFolder(accountUid, shown, noteIds) } }
  ]
}
// «폴더로 이동» of a note: opened where its own menu was.
export function moveNoteMenu(accountUid: string, noteId: string, folders: readonly NoteFolder[], now: string | null): void {
  const inside = folders.some(folder => folder.id === now) ? now : null
  const move = (folderId: string | null): void => { if (folderId !== inside) void changeNotes(accountUid, { kind: 'move', noteId, folderId }) }
  popupMenu.openAgain([
    folders.length > 0 && { label: tr('폴더 없음'), icon: inside ? space : <Check size={18} />, onSelect: () => move(null) },
    ...folders.map(folder => ({ label: folder.name, icon: folder.id === inside ? <Check size={18} /> : <Folder size={18} />, onSelect: () => move(folder.id) })),
    folders.length > 0 && 'separator',
    { label: tr('새 폴더'), icon: <FolderPlus size={18} />, onSelect: () => newNoteFolder(accountUid, folders, move) }
  ])
}
