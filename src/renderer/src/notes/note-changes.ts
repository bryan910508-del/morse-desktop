import type { NoteChange } from '../../../shared/note-changes'
import { desktop } from '../app/store'
import { controller, ui } from '../app/ui'
import { confirmBox } from '../ui/layers'
import { errorText } from '../app/format'
import { trackWrite } from '../app/drafts'
import { tr } from '../../../shared/i18n'

const failures: Record<NoteChange['kind'], string> = { 'folder-make': tr('폴더를 저장하지 못했습니다.'), 'folder-name': tr('폴더를 저장하지 못했습니다.'), move: tr('노트를 옮기지 못했어요.'),
  trash: tr('노트를 삭제하지 못했습니다.'), restore: tr('노트를 되살리지 못했어요.'), purge: tr('노트를 삭제하지 못했습니다.') }
export const noteChangeFailure = (kind: NoteChange['kind']): string => failures[kind]
// Shown at once, also without a line: main keeps it and sends it (accounts/note-changes.ts).
export async function changeNotes(accountUid: string, change: NoteChange): Promise<boolean> {
  try { await trackWrite(window.morse.changeNotes(accountUid, change)); return true }
  catch (reason) { controller.toast(errorText(reason, failures[change.kind]), 'error'); return false }
}
desktop.on(event => { if (event.type === 'note-change-refused' && event.accountUid === desktop.value?.activeAccountUid) controller.toast(failures[event.change], 'error') })

// The note open in the editor is acted on by its editor (note-editor.tsx registers here): its unsaved changes and device draft are its own.
// letGo: its last words are on the device and it writes no more; answers how it goes on if the note stays.
// words: what it says now; null until it is read.
// A note as it is written, to go to a chat (#1172).
export interface NotePage { title: string; body: string }
export interface OpenNoteActions { togglePin(): Promise<void>; letGo(): Promise<() => void>; words(): string | null; page(): NotePage }
export const openNoteActions = new Map<string, OpenNoteActions>()
// Deleted notes go to «최근 삭제된 노트», with what was typed in them and not saved; with a folder, all of its notes (contracts/1148-notes-like-memo.md §4).
// While note_shelf is off there is no such place: a note is asked about and deleted for good, as before.
export async function trashNotes(accountUid: string, noteIds: string[], folderId: string | null = null): Promise<boolean> {
  const gone = desktop.value?.spaceNotes?.shelf !== true
  if (gone && !await confirmBox({ title: tr('노트 삭제'), text: tr('이 노트를 삭제할까요? 저장하지 않은 변경도 함께 사라집니다.'), confirm: tr('삭제'), danger: true })) return false
  const open = noteIds.flatMap(id => openNoteActions.get(id) ?? []), back: (() => void)[] = []
  try { for (const editor of open) back.push(await editor.letGo()) }
  catch (reason) { for (const undo of back) undo(); controller.toast(errorText(reason, tr('편집 내용을 기기에 저장하지 못했습니다.')), 'error'); return false }
  if (!await changeNotes(accountUid, { kind: 'trash', folderId: gone ? null : folderId, notes: noteIds.map(noteId => ({ noteId, id: crypto.randomUUID() })), ...(gone ? { gone: true as const } : {}) })) { for (const undo of back) undo(); return false }
  if (noteIds.includes(ui().noteId ?? '')) controller.openNote(null)
  if (gone) controller.toast(tr('노트를 삭제했습니다.'))
  return true
}
