import { Pin, PinOff, Trash2 } from 'lucide-react'
import type { SpaceNoteRow } from '../../../shared/space-notes'
import { desktop } from '../app/store'
import { controller, ui } from '../app/ui'
import { errorText } from '../app/format'
import { trackWrite } from '../app/drafts'
import { runJournal } from '../app/channel-publish'
import { confirmBox } from '../ui/layers'
import { popupMenu } from '../ui/popup-menu'
import { reloadNotes } from './notes-state'
import { tr } from '../../../shared/i18n'

// #150 (review 12-01 20:3x, 1-07): a note row's right-click menu, as tdesktop's chat list row offers its entry menu
// (dialogs/dialogs_inner_widget.cpp:3954 contextMenuEvent → :4012 FillDialogsEntryMenu): pin and delete. The note open in the
// editor is acted on by its editor (note-editor.tsx registers here) — its unsaved changes and device draft are its own.
export interface OpenNoteActions { togglePin(): Promise<void>; remove(): Promise<void> }
export const openNoteActions = new Map<string, OpenNoteActions>()
const busy = new Set<string>()

export function noteRowMenu(accountUid: string, requestId: string | null, row: SpaceNoteRow, point: { x: number; y: number }): void {
  const open = openNoteActions.get(row.id)
  popupMenu.open(point, [
    { label: row.pinned ? tr('고정 해제') : tr('고정'), icon: row.pinned ? <PinOff size={18} /> : <Pin size={18} />, disabled: row.pinned === null || !requestId || busy.has(row.id),
      onSelect: () => { void (open ? open.togglePin() : togglePin(accountUid, requestId!, row)) } },
    'separator',
    { label: tr('노트 삭제'), icon: <Trash2 size={18} />, danger: true, disabled: !requestId || busy.has(row.id),
      onSelect: () => { void (open ? open.remove() : remove(accountUid, requestId!, row)) } }
  ])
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

async function remove(accountUid: string, requestId: string, row: SpaceNoteRow): Promise<void> {
  if (busy.has(row.id)) return
  if (!await confirmBox({ title: tr('노트 삭제'), text: tr('이 노트를 삭제할까요? 저장하지 않은 변경도 함께 사라집니다.'), confirm: tr('삭제'), danger: true })) return
  busy.add(row.id)
  try {
    // The note's device draft goes first, as the editor's own delete discards it (a draft left would count against the
    // drafts' bound and come back if the note did), and with it a save of it still waiting (#360).
    await window.morse.stopSpaceNoteText(accountUid, row.id)
    const record = await window.morse.readNoteEditDraft(accountUid, { noteId: row.id })
    if (record.revision) await window.morse.saveNoteEditDraft(accountUid, { noteId: row.id, expected: record.revision, revision: crypto.randomUUID(), draft: null })
    const result = await runJournal({
      current: () => desktop.value?.noteRemoval ?? null,
      refresh: () => window.morse.refreshNoteRemoval(accountUid),
      action: action => window.morse.noteRemovalAction(accountUid, action),
      prepare: id => window.morse.prepareNoteRemoval(accountUid, { id, requestId, noteId: row.id, version: row.version })
    }, {
      waiting: tr('이전 노트 삭제 결과를 확인하고 있습니다. 잠시 후 다시 시도해 주세요.'),
      denied: tr('지금은 이 노트를 삭제할 수 없습니다.'),
      rejected: tr('노트를 삭제하지 못했습니다.'),
      unknown: { accountUid, same: old => old.noteId === row.id, meaning: outcome => outcome === 'absent' ? 'done' : outcome === 'original' || outcome === 'different' ? 'not' : null,
        done: tr('노트를 삭제했습니다.'), not: tr('노트를 삭제하지 못했어요. 잠시 후 다시 시도해 주세요.'), after: () => { void reloadNotes(accountUid).catch(() => {}) } }
    })
    controller.toast(result === 'done' ? tr('노트를 삭제했습니다.') : tr('노트가 삭제됐는지 확인하지 못했어요. 노트 목록에서 확인해 주세요.'))
    await reloadNotes(accountUid, ui().noteId ?? undefined)
  } catch (reason) { controller.toast(errorText(reason, tr('노트를 삭제하지 못했습니다.')), 'error') }
  finally { busy.delete(row.id) }
}
