import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDownUp, ArrowLeft, Check, ChevronDown, Plus, Search, X } from 'lucide-react'
import { notePageSearch } from '../../../shared/space-note-search'
import { searchFold, searchText } from '../../../shared/search'
import { noteGroups, noteName, noteTime, type NoteOrder } from '../../../shared/space-notes-list'
import { useDesktop } from '../app/store'
import { controller, useUi } from '../app/ui'
import { dialogTime, noteGroupName, positionTime } from '../app/format'
import { SwipeBack, useSwipeBack } from '../history/use-swipe'
import { Spinner } from '../ui/controls'
import { openNotesList, useNotesRequest } from './notes-state'
import { noteRowMenu } from './note-actions'
import { pointFor, popupMenu } from '../ui/popup-menu'
import { openNewNote } from './new-note'
import { notesPlaceMenu, useNotesPlace } from './note-folders'
import { NoteTrash } from './note-trash'
import { ColumnConnection } from '../dialogs/connection-bar'
import '../styles/notes.css'
import { locale, tr } from '../../../shared/i18n'

// The order the notes stand in, kept on this device.
const orderKey = 'morse.notes.order', orders: NoteOrder[] = ['updated', 'created', 'title']
const keptOrder = (): NoteOrder => { try { const kept = localStorage.getItem(orderKey); return orders.find(order => order === kept) ?? 'updated' } catch { return 'updated' } }
const names = new Intl.Collator(locale(), { numeric: true })

// Left column for Morse space notes, laid out like Dialogs::Widget.
export function NotesWidget({ accountUid }: { accountUid: string }) {
  const requestId = useNotesRequest(accountUid)
  const snapshot = useDesktop(state => { const value = state?.spaceNotes; return value && requestId && value.requestId === requestId ? value : null })
  const selected = useUi(state => state.noteId)
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<Set<string> | null>(null)
  const [order, setOrder] = useState(keptOrder)
  // A folder deleted meanwhile is no place: all of them are shown. While note_shelf is off there are no places at all (main tells no folder then).
  const shelf = snapshot?.shelf === true, folders = snapshot?.folders ?? [], { folderId: placed, trash: deleted } = useNotesPlace(accountUid), trash = shelf && deleted, folder = folders.find(item => item.id === placed) ?? null, folderId = folder?.id ?? null
  const rows = useMemo(() => (snapshot?.rows ?? []).filter(row => !folderId || row.folderId === folderId), [snapshot, folderId])
  const listId = snapshot?.status === 'ready' ? snapshot.requestId : null, revision = snapshot?.status === 'ready' ? snapshot.revision : null
  useEffect(() => {
    setHits(null)
    if (!searchText(query) || !listId || !revision) return
    let request
    try { request = notePageSearch({ requestId: listId, revision, query }) } catch { return }
    let alive = true
    const timer = setTimeout(() => {
      void window.morse.searchNotePage(accountUid, request).then(result => { if (alive) setHits(new Set(result.hits.map(hit => hit.id))) }).catch(() => {})
    }, 250)
    return () => { alive = false; clearTimeout(timer) }
  }, [accountUid, query, listId, revision])
  const groups = useMemo(() => {
    if (snapshot?.status !== 'ready') return []
    const needle = searchFold(query)
    return noteGroups(rows.filter(row => !needle || (hits ? hits.has(row.id) : searchFold(`${row.title} ${row.preview}`).includes(needle))), order, Date.now(), names.compare)
  }, [snapshot, rows, query, hits, order])
  function sortMenu(point: { x: number; y: number }): void {
    const labels: Record<NoteOrder, string> = { updated: tr('편집일'), created: tr('생성일'), title: tr('제목') }
    popupMenu.open(point, orders.map(item => ({ label: labels[item], icon: item === order ? <Check size={18} /> : <span className="popup-menu-icon-space" aria-hidden />, onSelect: () => {
      setOrder(item); try { localStorage.setItem(orderKey, item) } catch { /* Kept while this window lives. */ }
    } })))
  }
  // #1183 (the user, 12-28: «데스크탑 노트에서 뒤로가기 제스쳐 안된다»): two fingers to the right go where the arrow goes, as over the channels (#639).
  const column = useRef<HTMLDivElement>(null), swipe = useSwipeBack(column, () => controller.showChats())
  return <div ref={column} className="dialogs-widget notes-widget">
    <SwipeBack frames={swipe} />
    <div className="top-bar dialogs-top">
      <button className="icon-button" aria-label={tr('대화 목록으로')} onClick={() => controller.showChats()}><ArrowLeft size={20} /></button>
      <span className="notes-title" />
      {!trash && <><button className="icon-button" aria-label={tr('정렬')} title={tr('정렬')} aria-haspopup="menu" onClick={event => sortMenu(pointFor(event, event.currentTarget))}><ArrowDownUp size={18} /></button>
      <button className="icon-button" aria-label={tr('새 노트')} onClick={openNewNote}><Plus size={20} /></button></>}
    </div>
    {/* How many there are is said once all of them are here. */}
    <h2 className="notes-heading">{shelf ? <button type="button" className="notes-place" aria-haspopup="menu" title={tr('폴더')} disabled={snapshot?.status !== 'ready'} onClick={event => { const box = event.currentTarget.getBoundingClientRect(); popupMenu.open({ x: box.left, y: box.bottom + 4 }, notesPlaceMenu(accountUid, folders, folder, trash, folder ? rows.map(row => row.id) : [])) }}>
      <span className="ellipsis">{trash ? tr('최근 삭제된 노트') : folder?.name ?? tr('노트')}</span><ChevronDown size={18} /></button>
      : <span className="ellipsis">{tr('노트')}</span>}{!trash && snapshot?.status === 'ready' && snapshot.rest === 'none' && rows.length > 0 && <small>{tr('{0}개', [rows.length])}</small>}</h2>
    {!trash && <div className="notes-search">
      <label className="search-field"><Search size={16} /><input value={query} maxLength={200} placeholder={tr('제목·본문 검색')} onChange={event => setQuery(event.target.value)} />
        {query && <button className="icon-button small" aria-label={tr('검색어 지우기')} onClick={() => setQuery('')}><X size={16} /></button>}</label>
    </div>}
    <div className="dialogs-scroll">
      {!snapshot || snapshot.status === 'loading' || snapshot.status === 'idle' ? <div className="dialogs-empty" role="status"><Spinner size={22} /></div>
        : snapshot.status !== 'ready' ? <div className="dialogs-empty" role="status"><p>{snapshot.message || tr('노트를 불러오지 못했습니다.')}</p><button className="button secondary" onClick={() => { void openNotesList(accountUid).catch(() => {}) }}>{tr('다시 불러오기')}</button></div>
          : trash ? <NoteTrash accountUid={accountUid} requestId={snapshot.requestId!} trash={snapshot.trash} /> : <>
              {groups.map(group => <section key={group.key} className="note-group" aria-label={group.name === null ? undefined : noteGroupName(group.name)}>
                {group.name !== null && <h3 className="note-group-name">{noteGroupName(group.name)}</h3>}
                <div className="note-group-rows">{group.rows.map(row => {
                  const name = noteName(row)
                  return <button key={row.id} type="button" className={`note-row${selected === row.id ? ' active' : ''}`} onClick={() => controller.openNote(row.id)}
                    onContextMenu={event => { event.preventDefault(); noteRowMenu(accountUid, requestId, row, pointFor(event, event.currentTarget)) }}>
                    <strong className="ellipsis">{name || tr('제목 없는 노트')}</strong>
                    <span className="note-row-preview ellipsis"><time>{dialogTime(positionTime(noteTime(row, order)))}</time>{row.title.trim() ? row.preview || tr('내용 없음') : ''}</span>
                  </button>
                })}</div>
              </section>)}
              {snapshot.rest !== 'none' ? <div className="notes-more" role="status">{snapshot.rest === 'loading' ? <Spinner size={18} /> : <button className="button flat" onClick={() => { void openNotesList(accountUid).catch(() => {}) }}>{tr('다시 불러오기')}</button>}</div>
                : !groups.length && <div className="dialogs-empty">{query ? <p>{tr('‘{0}’에 맞는 노트가 없습니다.', [query])}</p> : <><strong>{tr('아직 노트가 없습니다')}</strong><button className="button secondary" onClick={openNewNote}>{tr('새 노트 쓰기')}</button></>}</div>}
            </>}
    </div>
    <ColumnConnection accountUid={accountUid} />
  </div>
}
