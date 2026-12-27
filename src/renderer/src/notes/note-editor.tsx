import { OwnWords } from '../../../shared/own-words'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowLeft, EllipsisVertical, Pin, PinOff, RotateCcw, Trash2 } from 'lucide-react'
import type { NoteEditDraft } from '../../../shared/space-note-edit-drafts'
import { desktop, useDesktop } from '../app/store'
import { controller } from '../app/ui'
import { errorText, fullTime, positionTime } from '../app/format'
import { draftFlushers, trackWrite } from '../app/drafts'
import { queuedNoteText, runJournal, saveNoteText, stopNoteSave } from '../app/channel-publish'
import { Spinner } from '../ui/controls'
import { confirmBox } from '../ui/layers'
import { popupMenu, pointFor } from '../ui/popup-menu'
import { reloadNotes, useNotesRequest } from './notes-state'
import { NoteReadView } from './note-read-view'
import { toggleNoteCheck } from '../../../shared/notes-markdown'
import { editedDraft, meetNote, sameWords } from './note-draft'
import { openNoteActions } from './note-actions'
import '../styles/notes.css'
import { tr } from '../../../shared/i18n'
import { letterKey } from '../../../shared/shortcuts'

// A space note: edits are kept as a device draft while typing and sent to the
// server with Save (⌘/Ctrl+S) through the durable note save journal. #743: typing goes on while a save is on its way, and
// what was typed since stays in the field and in the draft.
export function NoteEditor({ accountUid, noteId, oneColumn, leftmost }: { accountUid: string; noteId: string; oneColumn: boolean; leftmost: boolean }) {
  const requestId = useNotesRequest(accountUid)
  const list = useDesktop(state => { const value = state?.spaceNotes; return value && requestId && value.requestId === requestId && value.status === 'ready' ? value : null })
  const row = list?.rows.find(item => item.id === noteId) ?? null
  const note = list?.selected?.id === noteId ? list.selected : null
  // This note's save, still on its way or just settled.
  const saveRecord = useDesktop(state => { const value = state?.noteTextSave?.pending; return value?.noteId === noteId ? value : null })
  const sending = saveRecord && saveRecord.state !== 'rejected' ? saveRecord.draft : null, going = saveRecord?.state === 'prepared' || saveRecord?.state === 'submitted'
  const [title, setTitle] = useState(''), [body, setBody] = useState('')
  const [loaded, setLoaded] = useState(false), [held, setHeld] = useState<NoteEditDraft | null>(null), [changed, setChanged] = useState(false)
  const [saving, setSaving] = useState(false), [busy, setBusy] = useState(false)
  const draft = useRef<{ revision: string; value: NoteEditDraft } | null>(null)
  const latest = useRef({ title: '', body: '' }), dirty = useRef(false), timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  // The note the words being typed stand on, while they have no draft yet.
  const typedOver = useRef<typeof note>(null), box = useRef<HTMLElement>(null)
  const chain = useRef<Promise<unknown>>(Promise.resolve())
  const noteRef = useRef(note), requestRef = useRef(requestId), sendingRef = useRef(sending)
  // The list goes for a moment when its connection drops or it is asked for again; the note open here stays as last seen.
  if (note) noteRef.current = note
  const shown = noteRef.current
  requestRef.current = requestId; sendingRef.current = sending
  const stale = Boolean(shown && held && meetNote(shown, held, sending) === 'changed')
  const hold = useCallback((record: { revision: string; value: NoteEditDraft } | null): void => { draft.current = record; if (record) typedOver.current = null; setHeld(record?.value ?? null) }, [])
  // B588 (D2): the body is a read view with pressable links until it is clicked; then the textarea, with the caret
  // where the click fell and the read view's scroll, until focus leaves it for something else in the window.
  const [editing, setEditing] = useState(false)
  const reading = useRef<HTMLDivElement>(null), field = useRef<HTMLTextAreaElement>(null)
  const pending = useRef<{ offset: number; scroll: number } | null>(null)
  useEffect(() => {
    const textarea = field.current, start = pending.current
    if (!editing || !textarea || !start) return
    pending.current = null
    textarea.focus({ preventScroll: true })
    textarea.setSelectionRange(start.offset, start.offset)
    textarea.scrollTop = start.scroll
  }, [editing])
  function startEditing(offset: number): void {
    pending.current = { offset, scroll: reading.current?.scrollTop ?? 0 }
    setEditing(true)
  }

  const queue = useCallback(<T,>(work: () => Promise<T>): Promise<T> => {
    const task = chain.current.then(work, work)
    chain.current = task.catch(() => {})
    return trackWrite(task)
  }, [])

  useEffect(() => {
    if (!list || !row || !requestId || list.selected?.id === noteId) return
    void window.morse.selectSpaceNote(accountUid, { requestId, noteId, version: row.version }).catch(reason => controller.toast(errorText(reason, tr('노트를 열지 못했습니다.')), 'error'))
  }, [list?.requestId, row?.version, list?.selected?.id])

  const readDraft = useCallback(async (): Promise<{ revision: string; value: NoteEditDraft } | null> => {
    const record = await window.morse.readNoteEditDraft(accountUid, { noteId })
    return record.draft && record.revision ? { revision: record.revision, value: record.draft } : null
  }, [accountUid, noteId])
  // The draft of the note shown, over the version the words stand on: when the list is away, or has a newer one by now, that newer one is not
  // written over but met as a change made elsewhere (meetNote).
  const openDraft = useCallback(async (): Promise<{ revision: string; value: NoteEditDraft }> => {
    if (draft.current) return draft.current
    const current = typedOver.current ?? noteRef.current, list = requestRef.current
    if (!current || !list) throw new Error(tr('노트 목록을 다시 불러와 주세요.'))
    const started = await window.morse.startNoteEditDraft(accountUid, { noteId, requestId: list, version: current.version, base: { title: current.title, body: current.body } })
    if (!started.draft || !started.revision) throw new Error(tr('편집을 시작하지 못했습니다.'))
    const record = { revision: started.revision, value: started.draft }
    hold(record); return record
  }, [accountUid, noteId, hold])
  // The last words typed, into the draft.
  const writeDown = useCallback(async (): Promise<void> => {
    clearTimeout(timer.current)
    if (!dirty.current || !noteRef.current) return
    dirty.current = false
    const content = latest.current
    const write = async (over: { revision: string; value: NoteEditDraft }): Promise<void> => {
      const revision = crypto.randomUUID()
      const record = await window.morse.saveNoteEditDraft(accountUid, { noteId, expected: over.revision, revision, draft: { ...over.value, title: content.title, body: content.body } })
      if (record.revision !== revision || !record.draft) throw new Error(tr('편집 내용을 저장하지 못했습니다.'))
      hold({ revision, value: record.draft })
    }
    try {
      const over = await openDraft()
      await write(over).catch(async error => {
        // The save on its way was answered meanwhile: the draft is the same words over the note as saved.
        const now = await readDraft().catch(() => null)
        if (!now || now.revision === over.revision || !sameWords(now.value, over.value)) throw error
        await write(now)
      })
    } catch (error) { dirty.current = true; throw error }
  }, [accountUid, noteId, hold, openDraft, readDraft])
  const flush = useCallback((): Promise<void> => queue(writeDown), [queue, writeDown])

  // The draft against the note as it now is: at the opening, when the note changed, and when a save was answered. Words typed
  // since the draft was last written are never replaced.
  const meet = useCallback((): Promise<void> => queue(async () => {
    if (!noteRef.current) return
    let record = await readDraft()
    const current = noteRef.current
    if (record && !dirty.current && meetNote(current, record.value, sendingRef.current) === 'spent') {
      await window.morse.saveNoteEditDraft(accountUid, { noteId, expected: record.revision, revision: crypto.randomUUID(), draft: null })
      record = null; hold(null)
      // ⌘S leaves the caret in the field: what is typed next has its draft at once, as when the field was entered (begin).
      if (box.current?.contains(document.activeElement) && document.activeElement?.matches('input, textarea')) record = await openDraft().catch(() => null)
    }
    hold(record)
    if (dirty.current) { await writeDown(); return }
    const words = record?.value ?? current
    latest.current = { title: words.title, body: words.body }
    setTitle(words.title); setBody(words.body); setChanged(Boolean(record && editedDraft(record.value)))
  }), [accountUid, noteId, queue, hold, openDraft, readDraft, writeDown])
  useEffect(() => {
    if (!note) return
    let alive = true
    void meet().catch(() => {
      if (!alive || loaded || dirty.current) return
      latest.current = { title: note.title, body: note.body }; setTitle(note.title); setBody(note.body)
    }).finally(() => { if (alive) setLoaded(true) })
    return () => { alive = false }
  }, [note?.version, saveRecord?.id, saveRecord?.state])

  useEffect(() => {
    draftFlushers.add(flush)
    return () => { draftFlushers.delete(flush); void flush().catch(() => {}) }
  }, [flush])

  // The draft is opened with the field, while the list has the note: words typed after the connection drops have where to go.
  const begin = (): void => { if (loaded) void queue(openDraft).catch(() => {}) }

  function change(next: { title?: string; body?: string }): void {
    if (!draft.current) typedOver.current ??= noteRef.current
    latest.current = { ...latest.current, ...next }; dirty.current = true
    if (next.title !== undefined) setTitle(next.title)
    if (next.body !== undefined) setBody(next.body)
    setChanged(true)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => { void flush().catch(reason => controller.toast(errorText(reason, tr('편집 내용을 기기에 저장하지 못했습니다.')), 'error')) }, 400)
  }

  // Notes format (contracts/notes-format.md §3-6): a box pressed in the read view turns its one mark and saves at once when
  // nothing else waits to be saved; with other changes waiting it joins them, saved with «저장».
  function toggleCheck(mark: number): void {
    if (saving || !loaded) return
    const next = toggleNoteCheck(latest.current.body, mark)
    if (next === null) return
    const alone = !changed && !stale
    change({ body: next })
    if (alone) void save()
  }

  async function save(): Promise<void> {
    if (saving || stale || !noteRef.current) return
    setSaving(true)
    try {
      await flush()
      if (!draft.current || !editedDraft(draft.current.value)) { setChanged(false); return }
      const result = await saveNoteText(accountUid, id => queue(async () => {
        await writeDown()
        const value = draft.current!
        await window.morse.prepareNoteTextSave(accountUid, { id, noteId, draftRevision: value.revision, draft: value.value })
      }))
      await meet()
      controller.toast(result === 'done' ? tr('노트를 저장했습니다.') : queuedNoteText)
      // The first page is live and brings the change itself; on another the note has moved to the first.
      if (result === 'done' && list && list.page.number > 1) await reloadNotes(accountUid, noteId)
    } catch (reason) { controller.toast(errorText(reason, tr('노트를 저장하지 못했습니다.')), 'error') }
    finally { setSaving(false) }
  }

  async function keepMine(): Promise<void> {
    if (busy || !draft.current) return
    setBusy(true)
    const id = crypto.randomUUID()
    try {
      await flush()
      const current = draft.current!
      const comparison = await window.morse.compareNoteEditDraft(accountUid, { id, noteId, draftRevision: current.revision })
      if (!comparison.current) throw new OwnWords(comparison.message || tr('현재 노트를 확인하지 못했습니다.'))
      const revision = crypto.randomUUID()
      const record = await trackWrite(window.morse.rebaseNoteEditDraft(accountUid, { id, noteId, draftRevision: current.revision, revision, draft: current.value, current: comparison.current, mode: 'keep-input' }))
      if (!record.draft || record.revision !== revision) throw new Error(tr('편집 기준을 바꾸지 못했습니다.'))
      hold({ revision, value: record.draft })
      latest.current = { title: record.draft.title, body: record.draft.body }
      setTitle(record.draft.title); setBody(record.draft.body); setChanged(editedDraft(record.draft))
    } catch (reason) { controller.toast(errorText(reason, tr('내 편집을 유지하지 못했습니다.')), 'error') }
    finally { void window.morse.closeNoteEditComparison(accountUid, id).catch(() => {}); setBusy(false) }
  }

  async function discard(ask = true): Promise<void> {
    if (ask && !await confirmBox({ title: tr('변경 버리기'), text: tr('저장하지 않은 변경을 버리고 서버에 저장된 내용을 볼까요?'), confirm: tr('버리기'), danger: true })) return
    if (!await stopNoteSave(accountUid, noteId, ask)) return
    await queue(async () => {
      clearTimeout(timer.current); dirty.current = false; typedOver.current = null
      const value = draft.current
      if (value) { await window.morse.saveNoteEditDraft(accountUid, { noteId, expected: value.revision, revision: crypto.randomUUID(), draft: null }); hold(null) }
    }).catch(reason => controller.toast(errorText(reason, tr('변경을 버리지 못했습니다.')), 'error'))
    const current = noteRef.current
    if (current) { latest.current = { title: current.title, body: current.body }; setTitle(current.title); setBody(current.body) }
    setChanged(false)
  }

  async function togglePin(): Promise<void> {
    const current = noteRef.current, list = requestRef.current
    if (!current || current.pinned === null || busy || !list) return
    setBusy(true)
    try {
      await flush()
      const result = await trackWrite(window.morse.setSpaceNotePin(accountUid, { id: crypto.randomUUID(), requestId: list, noteId, version: current.version, pinned: current.pinned, desired: !current.pinned }))
      if (result.outcome !== 'saved') { controller.toast(result.message, result.outcome === 'rejected' ? 'error' : 'default'); return }
      controller.toast(current.pinned ? tr('고정을 해제했습니다.') : tr('노트를 고정했습니다.'))
      await reloadNotes(accountUid, noteId)
    } catch (reason) { controller.toast(errorText(reason, tr('고정 상태를 바꾸지 못했습니다.')), 'error') }
    finally { setBusy(false) }
  }

  async function remove(): Promise<void> {
    const current = noteRef.current, list = requestRef.current
    if (!current || busy || !list) return
    if (!await confirmBox({ title: tr('노트 삭제'), text: tr('이 노트를 삭제할까요? 저장하지 않은 변경도 함께 사라집니다.'), confirm: tr('삭제'), danger: true })) return
    setBusy(true)
    try {
      await discard(false)
      const result = await runJournal({
        current: () => desktop.value?.noteRemoval ?? null,
        refresh: () => window.morse.refreshNoteRemoval(accountUid),
        action: action => window.morse.noteRemovalAction(accountUid, action),
        prepare: id => window.morse.prepareNoteRemoval(accountUid, { id, requestId: list, noteId, version: current.version })
      }, {
        waiting: tr('이전 노트 삭제 결과를 확인하고 있습니다. 잠시 후 다시 시도해 주세요.'),
        denied: tr('지금은 이 노트를 삭제할 수 없습니다.'),
        rejected: tr('노트를 삭제하지 못했습니다.'),
        unknown: { accountUid, same: old => old.noteId === noteId, meaning: outcome => outcome === 'absent' ? 'done' : outcome === 'original' || outcome === 'different' ? 'not' : null,
          done: tr('노트를 삭제했습니다.'), not: tr('노트를 삭제하지 못했어요. 잠시 후 다시 시도해 주세요.'), after: () => { void reloadNotes(accountUid).catch(() => {}) } }
      })
      controller.toast(result === 'done' ? tr('노트를 삭제했습니다.') : tr('노트가 삭제됐는지 확인하지 못했어요. 노트 목록에서 확인해 주세요.'))
      controller.openNote(null)
      await reloadNotes(accountUid)
    } catch (reason) { controller.toast(errorText(reason, tr('노트를 삭제하지 못했습니다.')), 'error') }
    finally { setBusy(false) }
  }

  // #150: the list row's menu acts on the open note through its editor (note-actions.tsx).
  const togglePinRef = useRef(togglePin), removeRef = useRef(remove)
  togglePinRef.current = togglePin; removeRef.current = remove
  useEffect(() => {
    const actions = { togglePin: () => togglePinRef.current(), remove: () => removeRef.current() }
    openNoteActions.set(noteId, actions)
    return () => { if (openNoteActions.get(noteId) === actions) openNoteActions.delete(noteId) }
  }, [noteId])

  const openMenu = (point: { x: number; y: number }): void => {
    const current = noteRef.current
    popupMenu.open(point, [
      { label: current?.pinned ? tr('고정 해제') : tr('고정'), icon: current?.pinned ? <PinOff size={18} /> : <Pin size={18} />, disabled: !current || current.pinned === null || busy, onSelect: () => { void togglePin() } },
      changed ? { label: tr('변경 버리기'), icon: <RotateCcw size={18} />, onSelect: () => { void discard() } } : null,
      'separator',
      { label: tr('노트 삭제'), icon: <Trash2 size={18} />, danger: true, disabled: !current || busy, onSelect: () => { void remove() } }
    ])
  }

  const updated = shown ? positionTime(shown.updated) : null
  const status = saving || going ? tr('저장 중…') : changed ? tr('저장하지 않은 변경이 있습니다') : updated !== null ? tr('{0} 수정', [fullTime(updated)]) : ''
  return <section ref={box} className="note-editor" aria-label={tr('노트')} onKeyDown={event => {
    if ((event.metaKey || event.ctrlKey) && !event.altKey && letterKey(event, 's')) { event.preventDefault(); void save() }
  }}>
    <header className={`top-bar${leftmost ? ' leftmost' : ''}`}>
      {oneColumn && <button className="icon-button" aria-label={tr('노트 목록으로')} onClick={() => controller.openNote(null)}><ArrowLeft size={20} /></button>}
      <span className="top-bar-title"><strong className="ellipsis">{title.trim() || tr('제목 없는 노트')}</strong><span className="ellipsis">{status}</span></span>
      <button className="button flat" disabled={!changed || saving || going || stale || !loaded} onClick={() => { void save() }}>{(saving || going) && <Spinner size={14} />}{tr('저장')}</button>
      <button className="icon-button" aria-label={tr('노트 메뉴')} disabled={!note} onClick={event => openMenu(pointFor(event, event.currentTarget))}>{busy ? <Spinner size={18} /> : <EllipsisVertical size={20} />}</button>
    </header>
    {stale && <div className="note-editor-bar" role="status">
      <span>{tr('다른 곳에서 이 노트가 바뀌었습니다. 내 편집을 어떻게 할까요?')}</span>
      <button className="button flat" disabled={busy} onClick={() => { void keepMine() }}>{tr('내 편집 유지')}</button>
      <button className="button flat" disabled={busy} onClick={() => { void discard() }}>{tr('저장된 내용 보기')}</button>
    </div>}
    {!loaded && !list ? <div className="empty-main"><Spinner size={24} /></div>
      : list && !row && !saving ? <div className="empty-main"><span className="service-pill">{tr('노트를 찾을 수 없습니다')}</span></div>
        : !loaded ? <div className="empty-main"><Spinner size={24} /></div>
          : <div className="note-editor-body">
            <input className="note-editor-title" value={title} maxLength={200} placeholder={tr('제목')} aria-label={tr('노트 제목')} onFocus={begin} onChange={event => change({ title: event.target.value })} />
            {/* An empty body has nothing to read: the textarea shows with its placeholder. A window losing focus keeps
                the textarea (the caret stays when the user comes back). */}
            {editing || !body
              ? <textarea ref={field} className="note-editor-text" value={body} maxLength={120000} placeholder={tr('내용을 입력하세요')} aria-label={tr('노트 내용')}
                onChange={event => change({ body: event.target.value })} onFocus={() => { setEditing(true); begin() }} onBlur={() => { if (document.hasFocus()) setEditing(false) }} />
              : <NoteReadView ref={reading} accountUid={accountUid} text={body} onEdit={startEditing} onToggle={toggleCheck} />}
            {shown?.created && <p className="note-editor-meta">{tr('{0} 작성', [fullTime(positionTime(shown.created) ?? 0)])}</p>}
          </div>}
  </section>
}
