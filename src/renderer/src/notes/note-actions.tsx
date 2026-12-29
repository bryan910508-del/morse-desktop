import { Copy, FolderInput, Pin, PinOff, Search, Share, Trash2 } from 'lucide-react'
import type { SpaceNoteRow } from '../../../shared/space-notes'
import { desktop } from '../app/store'
import { controller, ui } from '../app/ui'
import { errorText } from '../app/format'
import { trackWrite } from '../app/drafts'
import { copyText } from '../app/clipboard'
import { popupMenu, type MenuEntry } from '../ui/popup-menu'
import { reloadNotes } from './notes-state'
import { openNoteActions, trashNotes, type NotePage } from './note-changes'
import { moveNoteMenu } from './note-folders'
import { noteWords } from './note-paper'
import { shareNote } from './note-share-box'
import { readWords } from './note-text'
import { tr } from '../../../shared/i18n'

// #150 (review 12-01 20:3x, 1-07): a note row's right-click menu, as tdesktop's chat list row offers its entry menu
// (dialogs/dialogs_inner_widget.cpp:3954 contextMenuEvent → :4012 FillDialogsEntryMenu): pin and delete. The note open in the
// editor is acted on by its editor (note-editor.tsx registers here) — its unsaved changes and device draft are its own.
const busy = new Set<string>()

export function noteRowMenu(accountUid: string, requestId: string | null, row: SpaceNoteRow, point: { x: number; y: number }): void {
  const open = openNoteActions.get(row.id)
  popupMenu.open(point, [
    { label: row.pinned ? tr('고정 해제') : tr('고정'), icon: row.pinned ? <PinOff size={18} /> : <Pin size={18} />, disabled: row.pinned === null || !requestId || busy.has(row.id),
      onSelect: () => { void (open ? open.togglePin() : togglePin(accountUid, requestId!, row)) } },
    { label: tr('공유'), icon: <Share size={18} />, onSelect: () => { void shareRow(accountUid, row.id) } },
    moveNoteRow(accountUid, row),
    'separator',
    { label: tr('노트 삭제'), icon: <Trash2 size={18} />, danger: true, disabled: !requestId || busy.has(row.id), onSelect: () => { void trashNotes(accountUid, [row.id]) } }
  ])
}

export const moveNoteRow = (accountUid: string, row: SpaceNoteRow): MenuEntry => desktop.value?.spaceNotes?.shelf === true &&
  ({ label: tr('폴더로 이동'), icon: <FolderInput size={18} />, onSelect: () => moveNoteMenu(accountUid, row.id, desktop.value?.spaceNotes?.folders ?? [], row.folderId) })
// What an open note's «…» does with its words; the page of a new one has these alone.
export function noteTextRows(accountUid: string, words: () => string, disabled: boolean, find: () => void, page?: () => NotePage): MenuEntry[] {
  return [
    { label: tr('노트에서 찾기'), icon: <Search size={18} />, disabled, onSelect: find },
    { label: tr('공유'), icon: <Share size={18} />, disabled, onSelect: () => shareNote(accountUid, words(), page?.()) },
    { label: tr('텍스트 복사'), icon: <Copy size={18} />, disabled, onSelect: () => {
      const text = words()
      if (!text) return
      const copied = copyText(text)
      controller.toast(copied ? tr('복사했습니다.') : tr('복사하지 못했습니다.'), copied ? 'default' : 'error')
    } }
  ]
}

// The note open in the editor says what is on its page; another, what was typed in it and not saved yet, else what the list holds.
async function shareRow(accountUid: string, noteId: string): Promise<void> {
  try {
    const open = openNoteActions.get(noteId)
    let words = open?.words() ?? null, page = words === null ? undefined : open!.page()
    if (words === null) {
      const note = (await window.morse.readNoteEditDraft(accountUid, { noteId })).draft ?? await window.morse.readNoteText(accountUid, noteId)
      if (!note) { controller.toast(tr('노트를 찾을 수 없습니다'), 'error'); return }
      words = noteWords(note.title, readWords(note.body)); page = { title: note.title, body: note.body }
    }
    if (desktop.value?.activeAccountUid === accountUid) shareNote(accountUid, words, page)
  } catch (reason) { controller.toast(errorText(reason, tr('노트를 불러오지 못했습니다.')), 'error') }
}

async function togglePin(accountUid: string, requestId: string, row: SpaceNoteRow): Promise<void> {
  if (row.pinned === null || busy.has(row.id)) return
  busy.add(row.id)
  try {
    const result = await trackWrite(window.morse.setSpaceNotePin(accountUid, { id: crypto.randomUUID(), requestId, noteId: row.id, version: row.version, pinned: row.pinned, desired: !row.pinned }))
    if (result.outcome !== 'saved') { controller.toast(result.message, result.outcome === 'rejected' ? 'error' : 'default'); return }
    controller.toast(row.pinned ? tr('고정을 해제했습니다.') : tr('노트를 고정했습니다.'))
    await reloadNotes(accountUid, ui().noteId ?? undefined)
  } catch (reason) { controller.toast(errorText(reason, tr('고정 상태를 바꾸지 못했습니다.')), 'error') }
  finally { busy.delete(row.id) }
}
