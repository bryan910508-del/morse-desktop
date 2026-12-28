import { OwnWords } from '../../../shared/own-words'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowLeft, EllipsisVertical, Pin, PinOff, Trash2 } from 'lucide-react'
import type { NoteEditDraft } from '../../../shared/space-note-edit-drafts'
import { incomingNote, laterNote, noteDraftDirty, sameNoteText, type NoteBase, type NoteText } from '../../../shared/space-note-text-save'
import { desktop, useDesktop } from '../app/store'
import { controller } from '../app/ui'
import { errorText, fullTime, positionTime } from '../app/format'
import { draftFlushers, trackWrite } from '../app/drafts'
import { waitFor } from '../app/contacts'
import { runJournal } from '../app/channel-publish'
import { SwipeBack, useSwipeBack } from '../history/use-swipe'
import { Spinner } from '../ui/controls'
import { confirmBox } from '../ui/layers'
import { popupMenu, pointFor } from '../ui/popup-menu'
import { reloadNotes, useNotesRequest } from './notes-state'
import { NoteReadView } from './note-read-view'
import { toggleNoteCheck } from '../../../shared/notes-markdown'
import { openNoteActions } from './note-actions'
import '../styles/notes.css'
import { tr } from '../../../shared/i18n'
import { letterKey } from '../../../shared/shortcuts'

// A space note: edits are kept as a device draft while typing and go to the server by themselves (#360, contracts/360-note-autosave.md), when tdesktop
// sends a draft to the cloud: after 14 s without typing (kSaveCloudDraftIdleTimeout, history_widget.cpp:235 · :2394), and at once when the note is left
// (:2876 · :2905), the window goes behind or the app quits; ⌘/Ctrl+S too. Nothing is sent while nothing is unsaved. #743: typing goes on while a save
// is on its way, and what was typed since stays in the field and in the draft.
const draftMs = 400, idleMs = 14000, quitMs = 3000, listMs = 3000
const noteBase = (note: NoteBase): NoteBase => ({ version: note.version, title: note.title, body: note.body })
const draftBase = (draft: NoteEditDraft): NoteBase => ({ version: draft.baseVersion, title: draft.baseTitle, body: draft.baseBody })
export function NoteEditor({ accountUid, noteId, oneColumn, leftmost }: { accountUid: string; noteId: string; oneColumn: boolean; leftmost: boolean }) {
  const requestId = useNotesRequest(accountUid)
  const list = useDesktop(state => { const value = state?.spaceNotes; return value && requestId && value.requestId === requestId && value.status === 'ready' ? value : null })
  const row = list?.rows.find(item => item.id === noteId) ?? null
  const note = list?.selected?.id === noteId ? list.selected : null
  const [title, setTitle] = useState(''), [body, setBody] = useState('')
  const [loaded, setLoaded] = useState(false), [stale, setStaleState] = useState(false), [unsent, setUnsentState] = useState(false)
  const [saving, setSaving] = useState(false), [busy, setBusy] = useState(false)
  // The device's draft as last written, and the words in the fields, which it follows a moment later.
  const draft = useRef<{ revision: string; value: NoteEditDraft } | null>(null)
  const latest = useRef<NoteText>({ title: '', body: '' }), dirty = useRef(false), timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  // The newest the server is known to have held — what the words in the fields stand on — and how many saves are on their way.
  const base = useRef<NoteBase>({ version: '', title: '', body: '' }), underWay = useRef(0)
  // Words of mine are in the device's draft that main has not been asked about: it may have sent them by itself (the connection came back), and what the
  // list brings may be those.
  const told = useRef(false)
  const staleRef = useRef(false), unsentRef = useRef(false), ready = useRef(false), left = useRef(false), idle = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const box = useRef<HTMLElement>(null), chain = useRef<Promise<unknown>>(Promise.resolve())
  const noteRef = useRef(note), requestRef = useRef(requestId), listRef = useRef(list)
  // The list goes for a moment when its connection drops or it is asked for again; the note open here stays as last seen.
  if (note) noteRef.current = note
  const shown = noteRef.current
  requestRef.current = requestId; listRef.current = list
  const setStale = (value: boolean): void => { staleRef.current = value; setStaleState(value) }
  const setUnsent = (value: boolean): void => { unsentRef.current = value; setUnsentState(value) }
  const unsaved = (): boolean => !sameNoteText(latest.current, base.current)
  const typing = (): boolean => Boolean(box.current?.contains(document.activeElement) && document.activeElement?.matches('input, textarea'))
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

  // The device's draft of these words, over the version they stand on. It is opened with the field: words typed after the connection drops, or as the
  // lock comes, have where to go.
  const openDraft = useCallback(async (): Promise<{ revision: string; value: NoteEditDraft }> => {
    if (draft.current) return draft.current
    const list = requestRef.current, over = base.current
    if (!ready.current || !list) throw new Error(tr('노트 목록을 다시 불러와 주세요.'))
    const started = await window.morse.startNoteEditDraft(accountUid, { noteId, requestId: list, version: over.version, base: { title: over.title, body: over.body } })
    if (!started.draft || !started.revision) throw new Error(tr('편집을 시작하지 못했습니다.'))
    draft.current = { revision: started.revision, value: started.draft }
    return draft.current
  }, [accountUid, noteId])
  // The last words typed, into the draft.
  const flush = useCallback((): Promise<void> => queue(async () => {
    clearTimeout(timer.current)
    if (!dirty.current || !ready.current) return
    dirty.current = false; told.current = true
    const content = latest.current, held = draft.current
    const write = async (): Promise<void> => {
      const over = await openDraft(), revision = crypto.randomUUID()
      const record = await window.morse.saveNoteEditDraft(accountUid, { noteId, expected: over.revision, revision, draft: { ...over.value, title: content.title, body: content.body } })
      if (record.revision !== revision || !record.draft) throw new Error(tr('편집 내용을 저장하지 못했습니다.'))
      draft.current = { revision, value: record.draft }
    }
    // Once more from what the device has, whose revision this window may have missed.
    try { await write().catch(async () => { draft.current = null; await write() }) }
    catch (error) { dirty.current = true; draft.current ??= held; throw error }
  }), [accountUid, noteId, queue, openDraft])
  // The draft is let go — the server has its words, or they were thrown away — and begun anew where the caret is in the note.
  const renew = useCallback((): Promise<void> => queue(async () => {
    const value = draft.current
    if (value) { draft.current = null; await window.morse.saveNoteEditDraft(accountUid, { noteId, expected: value.revision, revision: crypto.randomUUID(), draft: null }) }
    if (typing()) await openDraft()
  }), [accountUid, noteId, queue, openDraft])
  const show = (value: NoteText): void => {
    // A caret in the text stays where it was when another device's text takes its place.
    const textarea = field.current, caret = textarea && document.activeElement === textarea ? textarea.selectionStart : null
    latest.current = { title: value.title, body: value.body }; setTitle(value.title); setBody(value.body)
    if (caret !== null) requestAnimationFrame(() => field.current?.setSelectionRange(Math.min(caret, value.body.length), Math.min(caret, value.body.length)))
  }

  // What the list brings while the editor is open. A save on its way may be what it brings: that is told apart once the save has ended (commit).
  const incoming = (): void => {
    if (!noteRef.current || !ready.current || underWay.current) return
    const now = noteBase(noteRef.current), kind = incomingNote(now, base.current, latest.current)
    if (kind === 'none') return
    // Main knows whether it was one of my own, sent later: the save it makes now says so, or that the note was written elsewhere.
    if (kind === 'ask' || (kind === 'show' && (unsentRef.current || told.current))) { void commit(); return }
    base.current = now; setStale(false); setUnsent(false)
    void renew().catch(() => {})
    if (kind === 'show') show(now)
  }

  // The words go to the server, by way of the device. Main settles how it ended (accounts/space-note-text-save.ts) and sends again by itself what waits.
  const commit = useCallback(async (asked = false): Promise<void> => {
    clearTimeout(idle.current)
    // One that did not go may go later by itself, also when the words were taken back meanwhile.
    if (!ready.current || staleRef.current || (!unsaved() && !unsentRef.current && !told.current)) return
    let settled = false
    underWay.current++; if (unsaved() || unsentRef.current) setSaving(true)
    try {
      await flush()
      const mine = unsentRef.current || told.current
      told.current = false
      const result = await window.morse.saveSpaceNoteText(accountUid, noteId)
      const going = result.outcome === 'failed' || result.outcome === 'waiting', moved = Boolean(result.base && laterNote(result.base.version, base.current.version))
      if (moved) base.current = result.base!
      if (result.outcome === 'changed') setStale(true)
      settled = !going && (moved || mine || result.outcome === 'changed')
      // Said once, or as often as it is asked for; it is tried again with the next words.
      if (result.outcome === 'failed' && (asked || !unsentRef.current)) controller.toast(tr('노트를 저장하지 못했습니다.'), 'error')
      setUnsent(going)
      // The first page is live and brings the change itself; on another the note has moved to the first.
      if (result.outcome === 'saved' && !left.current && listRef.current && listRef.current.page.number > 1) await reloadNotes(accountUid, noteId).catch(() => {})
    } catch (reason) {
      if (!left.current && (asked || !unsentRef.current)) controller.toast(errorText(reason, tr('노트를 저장하지 못했습니다.')), 'error')
      setUnsent(true)
    } finally { underWay.current--; setSaving(underWay.current > 0); if (settled) incomingRef.current() }
  }, [accountUid, noteId, flush])
  const incomingRef = useRef(incoming)
  incomingRef.current = incoming

  useEffect(() => {
    if (!note) return
    if (ready.current) { incoming(); return }
    let alive = true
    const open = (record: { revision: string; value: NoteEditDraft } | null): void => {
      if (!alive || ready.current || !noteRef.current) return
      const now = noteBase(noteRef.current), kept = record?.value
      // One with nothing unsaved counts only while the list has not brought what it stands on.
      const mine = kept && (noteDraftDirty(kept) || !laterNote(now.version, kept.baseVersion)) ? record : null
      draft.current = mine; base.current = mine ? draftBase(mine.value) : now; ready.current = true; told.current = Boolean(mine)
      show(mine ? mine.value : now); setLoaded(true)
      // Words left on this device from before go as if just typed, unless the note has been written since: that is settled at once.
      if (unsaved()) idle.current = setTimeout(() => { void commit() }, idleMs)
      incoming()
    }
    void window.morse.readNoteEditDraft(accountUid, { noteId }).then(record => open(record.draft && record.revision ? { revision: record.revision, value: record.draft } : null)).catch(() => open(null))
    return () => { alive = false }
  }, [note?.version])

  useEffect(() => {
    left.current = false
    // Quitting waits for the device's copy, and three seconds at most for the server's; what did not make it goes at the next start.
    const leave = async (): Promise<void> => { await flush(); await Promise.race([commit(), new Promise<void>(resolve => { setTimeout(resolve, quitMs) })]) }
    const behind = (): void => { void commit() }
    draftFlushers.add(leave); window.addEventListener('blur', behind)
    return () => { left.current = true; draftFlushers.delete(leave); window.removeEventListener('blur', behind); void flush().catch(() => {}).then(() => commit()) }
  }, [flush, commit])

  const begin = (): void => { if (loaded) void queue(openDraft).catch(() => {}) }

  function change(next: { title?: string; body?: string }): void {
    latest.current = { ...latest.current, ...next }; dirty.current = true
    if (next.title !== undefined) setTitle(next.title)
    if (next.body !== undefined) setBody(next.body)
    clearTimeout(timer.current); clearTimeout(idle.current)
    timer.current = setTimeout(() => { void flush().catch(reason => controller.toast(errorText(reason, tr('편집 내용을 기기에 저장하지 못했습니다.')), 'error')) }, draftMs)
    idle.current = setTimeout(() => { void commit() }, idleMs)
  }

  // Notes format (contracts/notes-format.md §3-6): a box pressed in the read view turns its one mark and goes at once, unless
  // other changes are waiting to go: it goes with them.
  function toggleCheck(mark: number): void {
    if (!loaded) return
    const next = toggleNoteCheck(latest.current.body, mark)
    if (next === null) return
    const alone = !unsaved() || underWay.current > 0
    change({ body: next })
    if (alone) void commit()
  }

  async function keepMine(): Promise<void> {
    if (busy) return
    setBusy(true)
    const id = crypto.randomUUID()
    try {
      await flush()
      // The draft as the device holds it: a save since may have moved its base.
      const kept = await window.morse.readNoteEditDraft(accountUid, { noteId })
      if (!kept.draft || !kept.revision) throw new Error(tr('내 편집을 유지하지 못했습니다.'))
      const comparison = await window.morse.compareNoteEditDraft(accountUid, { id, noteId, draftRevision: kept.revision })
      if (!comparison.current) throw new OwnWords(comparison.message || tr('현재 노트를 확인하지 못했습니다.'))
      const revision = crypto.randomUUID()
      const record = await trackWrite(window.morse.rebaseNoteEditDraft(accountUid, { id, noteId, draftRevision: kept.revision, revision, draft: kept.draft, current: comparison.current, mode: 'keep-input' }))
      if (!record.draft || record.revision !== revision) throw new Error(tr('편집 기준을 바꾸지 못했습니다.'))
      draft.current = { revision, value: record.draft }; base.current = draftBase(record.draft)
      setStale(false); void commit()
    } catch (reason) { controller.toast(errorText(reason, tr('내 편집을 유지하지 못했습니다.')), 'error') }
    finally { void window.morse.closeNoteEditComparison(accountUid, id).catch(() => {}); setBusy(false) }
  }

  async function discard(ask = true): Promise<void> {
    if (ask && !await confirmBox({ title: tr('변경 버리기'), text: tr('저장하지 않은 변경을 버리고 서버에 저장된 내용을 볼까요?'), confirm: tr('버리기', [], 'changes'), danger: true })) return
    clearTimeout(timer.current); clearTimeout(idle.current)
    try {
      await window.morse.stopSpaceNoteText(accountUid, noteId)
      clearTimeout(timer.current); clearTimeout(idle.current); dirty.current = false
      const seen = noteRef.current
      if (seen && laterNote(seen.version, base.current.version)) base.current = noteBase(seen)
      show(base.current); setUnsent(false); setStale(false)
      await renew()
    } catch (reason) { controller.toast(errorText(reason, tr('변경을 버리지 못했습니다.')), 'error') }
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
      // A save that had just gone moved the note on: the list brings that version, and it is the one deleted.
      const listed = (): string => { const seen = desktop.value?.spaceNotes?.selected; return seen?.id === noteId ? seen.version : current.version }
      await waitFor(() => laterNote(base.current.version, listed()) ? null : true, listMs).catch(() => {})
      const from = requestRef.current ?? list, version = listed()
      const result = await runJournal({
        current: () => desktop.value?.noteRemoval ?? null,
        refresh: () => window.morse.refreshNoteRemoval(accountUid),
        action: action => window.morse.noteRemovalAction(accountUid, action),
        prepare: id => window.morse.prepareNoteRemoval(accountUid, { id, requestId: from, noteId, version })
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
      'separator',
      { label: tr('노트 삭제'), icon: <Trash2 size={18} />, danger: true, disabled: !current || busy, onSelect: () => { void remove() } }
    ])
  }

  const updated = shown ? positionTime(shown.updated) : null
  const status = saving ? tr('저장 중…') : unsent ? tr('저장하지 않은 변경이 있습니다') : updated !== null ? tr('{0} 수정', [fullTime(updated)]) : ''
  // #1183: out of the note, as the arrow of a narrow window goes; beside the list too, as a chat closes there. What is typed is saved on the way out, as ever.
  const swipe = useSwipeBack(box, () => controller.openNote(null))
  return <section ref={box} className="note-editor" aria-label={tr('노트')} onKeyDown={event => {
    if ((event.metaKey || event.ctrlKey) && !event.altKey && letterKey(event, 's')) { event.preventDefault(); void commit(true) }
  }}>
    <SwipeBack frames={swipe} />
    <header className={`top-bar${leftmost ? ' leftmost' : ''}`}>
      {oneColumn && <button className="icon-button" aria-label={tr('노트 목록으로')} onClick={() => controller.openNote(null)}><ArrowLeft size={20} /></button>}
      <span className="top-bar-title"><strong className="ellipsis">{title.trim() || tr('제목 없는 노트')}</strong><span className="ellipsis">{status}</span></span>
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
