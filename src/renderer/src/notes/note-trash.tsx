import { useEffect, useState } from 'react'
import { RotateCcw, Trash2 } from 'lucide-react'
import { noteTrashDays, noteTrashLeft, type TrashedNote } from '../../../shared/note-changes'
import type { SpaceNotesSnapshot } from '../../../shared/space-notes'
import { noteName } from '../../../shared/space-notes-list'
import { controller } from '../app/ui'
import { errorText } from '../app/format'
import { Spinner } from '../ui/controls'
import { Box, confirmBox } from '../ui/layers'
import { pointFor, popupMenu } from '../ui/popup-menu'
import { changeNotes } from './note-changes'
import { NoteReadView } from './note-read-view'
import { tr } from '../../../shared/i18n'

// #1148 (contracts/1148-notes-like-memo.md §4): the notes deleted in the last thirty days. They are read, brought back or deleted for good, never written.
const restore = (accountUid: string, noteId: string): Promise<boolean> => changeNotes(accountUid, { kind: 'restore', noteId, id: crypto.randomUUID() })
async function purge(accountUid: string, noteIds: string[], all: boolean): Promise<boolean> {
  if (!await confirmBox({ title: all ? tr('노트 {0}개를 삭제할까요?', [noteIds.length]) : tr('이 노트를 삭제할까요?'), text: noteIds.length > 1 ? tr('내 모든 기기에서 영구적으로 삭제돼요.', [], 'many') : tr('내 모든 기기에서 영구적으로 삭제돼요.'), confirm: tr('영구 삭제', [], 'deleted'), danger: true })) return false
  return changeNotes(accountUid, { kind: 'purge', noteIds })
}
function TrashedNoteBox({ accountUid, note, close }: { accountUid: string; note: TrashedNote; close(): void }) {
  const [text, setText] = useState<{ title: string; body: string } | null>(null), [error, setError] = useState('')
  useEffect(() => {
    let alive = true
    void window.morse.readNoteText(accountUid, note.id).then(value => { if (!alive) return; if (value) setText(value); else setError(tr('노트를 찾을 수 없습니다')) }).catch(reason => { if (alive) setError(errorText(reason, tr('노트를 불러오지 못했습니다.'))) })
    return () => { alive = false }
  }, [accountUid, note.id])
  return <Box title={noteName(note) || tr('제목 없는 노트')} width={480} buttons={<>
    <button className="button flat danger" onClick={() => { void purge(accountUid, [note.id], false).then(done => { if (done) close() }) }}>{tr('영구 삭제', [], 'deleted')}</button>
    <button className="button flat" onClick={close}>{tr('닫기')}</button>
    <button className="button flat" onClick={() => { close(); void restore(accountUid, note.id) }}>{tr('되살리기')}</button>
  </>}>
    {error ? <p className="box-error" role="alert">{error}</p> : !text ? <div className="dialogs-empty" role="status"><Spinner size={22} /></div>
      : <div className="note-trash-text">{text.body ? <NoteReadView accountUid={accountUid} text={text.body} /> : <p className="box-note">{tr('내용 없음')}</p>}</div>}
  </Box>
}
export function NoteTrash({ accountUid, requestId, trash }: { accountUid: string; requestId: string; trash: SpaceNotesSnapshot['trash'] }) {
  useEffect(() => {
    void window.morse.showNoteTrash(accountUid, requestId, true).catch(() => {})
    return () => { void window.morse.showNoteTrash(accountUid, requestId, false).catch(() => {}) }
  }, [accountUid, requestId])
  const rows = trash?.rows ?? [], now = Date.now()
  const menu = (note: TrashedNote, point: { x: number; y: number }): void => popupMenu.open(point, [
    { label: tr('되살리기'), icon: <RotateCcw size={18} />, onSelect: () => { void restore(accountUid, note.id) } }, 'separator',
    { label: tr('영구 삭제', [], 'deleted'), icon: <Trash2 size={18} />, danger: true, onSelect: () => { void purge(accountUid, [note.id], false) } }
  ])
  if (trash?.status === 'error') return <div className="dialogs-empty" role="status"><p>{tr('노트를 불러오지 못했습니다.')}</p><button className="button secondary" onClick={() => { void window.morse.showNoteTrash(accountUid, requestId, true).catch(() => {}) }}>{tr('다시 불러오기')}</button></div>
  if (!rows.length && trash?.status !== 'ready') return <div className="dialogs-empty" role="status"><Spinner size={22} /></div>
  if (!rows.length) return <div className="dialogs-empty"><strong>{tr('최근 삭제된 노트가 없어요')}</strong></div>
  return <>
    <p className="note-trash-note">{tr('지운 노트는 {0}일 동안 여기에 있다가 완전히 지워져요.', [noteTrashDays])}</p>
    <section className="note-group"><div className="note-group-rows">{rows.map(note => <button key={note.id} type="button" className="note-row" onClick={() => controller.showLayer(close => <TrashedNoteBox accountUid={accountUid} note={note} close={close} />)}
      onContextMenu={event => { event.preventDefault(); menu(note, pointFor(event, event.currentTarget)) }}>
      <strong className="ellipsis">{noteName(note) || tr('제목 없는 노트')}</strong>
      <span className="note-row-preview ellipsis"><time>{tr('{0}일 남음', [noteTrashLeft(note.deletedAt, now)])}</time>{note.title.trim() ? note.preview || tr('내용 없음') : ''}</span>
    </button>)}</div></section>
    <div className="notes-more"><button className="button flat danger" onClick={() => { void purge(accountUid, rows.map(note => note.id), true) }}>{tr('모두 영구 삭제')}</button></div>
  </>
}
