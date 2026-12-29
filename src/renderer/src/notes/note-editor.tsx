import { OwnWords } from '../../../shared/own-words'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowLeft, EllipsisVertical, Pin, PinOff, Trash2 } from 'lucide-react'
import type { NoteEditDraft } from '../../../shared/space-note-edit-drafts'
import { incomingNote, laterNote, noteDraftDirty, sameNoteText, type NoteBase, type NoteText } from '../../../shared/space-note-text-save'
import { desktop, useDesktop } from '../app/store'
import { controller, ui } from '../app/ui'
import { errorText, fullTime, positionTime } from '../app/format'
import { draftFlushers, trackWrite } from '../app/drafts'
import { SwipeBack, useSwipeBack } from '../history/use-swipe'
import { Spinner } from '../ui/controls'
import { confirmBox } from '../ui/layers'
import { popupMenu, pointFor } from '../ui/popup-menu'
import { reloadNotes, useNotesRequest } from './notes-state'
import type { NoteCaret, NoteFieldHandle } from './note-field'
import { notePaper, pageWords, titleCaret } from './note-paper'
import { NoteFind, NoteTools } from './note-bar'
import { openNoteActions, trashNotes } from './note-changes'
import { moveNoteRow, noteTextRows } from './note-actions'
import '../styles/notes.css'
import { tr } from '../../../shared/i18n'
import { letterKey } from '../../../shared/shortcuts'
import { useShortcut } from '../app/shortcuts'

// A space note: edits are kept as a device draft while typing and go to the server by themselves (#360, contracts/360-note-autosave.md), when tdesktop
// sends a draft to the cloud: after 14 s without typing (kSaveCloudDraftIdleTimeout, history_widget.cpp:235 · :2394), and at once when the note is left
// (:2876 · :2905), the window goes behind or the app quits; ⌘/Ctrl+S too. Nothing is sent while nothing is unsaved. #743: typing goes on while a save
// is on its way, and what was typed since stays in the field and in the draft.
const draftMs = 400, idleMs = 14000, quitMs = 3000
// A page that goes on as another note — one deleted elsewhere (its words are a new one), or a new one (new-note.tsx): where the caret stood in the text or
// the title. The words are the note's own unsaved ones on the device.
interface Carried { noteId: string; offset: number | null; title?: number | null }
let carried: Carried | null = null
export function carryNote(value: Carried): void { carried = value }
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
  // The new note these words are in, this one having been deleted elsewhere (contracts/1148-notes-like-memo.md §7-2); shown once the list has it.
  const [went, setWent] = useState<string | null>(null), removing = useRef(false)
  const gone = Boolean(list && !row && list.rest === 'none')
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
  const typing = (): boolean => Boolean(box.current?.contains(document.activeElement) && document.activeElement?.matches('input, .cm-content'))
  const heading = useRef<HTMLInputElement>(null), field = useRef<NoteFieldHandle>(null)
  const pending = useRef<number | null>(null), titleAt = useRef<number | null>(null), [caret, setCaret] = useState<NoteCaret>({ shape: 'body', look: 0 }), [finding, setFinding] = useState(false)
  useEffect(() => { if (loaded && pending.current !== null) { field.current?.focus(pending.current); pending.current = null }
    if (loaded && titleAt.current !== null) { titleCaret(heading, titleAt.current); titleAt.current = null } }, [loaded])
  useShortcut(20, command => { if (command !== 'find-message' || !loaded) return false; setFinding(true); return true })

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
    if (!dirty.current || !ready.current || removing.current) return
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
    latest.current = { title: value.title, body: value.body }; setTitle(value.title); setBody(value.body)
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
    if (!ready.current || removing.current || staleRef.current || (!unsaved() && !unsentRef.current && !told.current)) return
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
      if (result.noteId) setWent(result.noteId)
      // Deleted elsewhere, and nothing written that is worth a note.
      if (result.outcome === 'missing') base.current = { ...base.current, ...latest.current }
      settled = !going && (moved || mine || result.outcome === 'changed')
      // Said once, or as often as it is asked for; it is tried again with the next words.
      if (result.outcome === 'failed' && !removing.current && (asked || !unsentRef.current)) controller.toast(tr('노트를 저장하지 못했습니다.'), 'error')
      setUnsent(going)
    } catch (reason) {
      if (!left.current && !removing.current && (asked || !unsentRef.current)) controller.toast(errorText(reason, tr('노트를 저장하지 못했습니다.')), 'error')
      setUnsent(true)
    } finally { underWay.current--; setSaving(underWay.current > 0); if (settled) incomingRef.current() }
  }, [accountUid, noteId, flush])
  // Deleted elsewhere with words of mine unsaved — also over a question that no longer has two sides: they go now, and are a note of their own.
  useEffect(() => { if (gone && ready.current && !went) { if (staleRef.current) setStale(false); void commit() } }, [gone])
  const there = Boolean(went && list?.rows.some(item => item.id === went))
  useEffect(() => {
    if (!there || !went) return
    void flush().catch(() => {}).then(() => {
      if (left.current || ui().noteId !== noteId) return
      const offset = field.current?.caret() ?? null
      carryNote({ noteId: went, offset })
      controller.openNote(went)
    })
  }, [there])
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
      const over = carried?.noteId === noteId ? carried : null
      carried = null
      if (over) { pending.current = over.offset; titleAt.current = over.title ?? null }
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
    return () => { left.current = true; draftFlushers.delete(leave); window.removeEventListener('blur', behind); void flush().catch(reason => { if (!removing.current) controller.toast(errorText(reason, tr('편집 내용을 기기에 저장하지 못했습니다.')), 'error') }).then(() => commit()) }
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

  // Notes format (contracts/notes-format.md §3-6): a box pressed goes at once, unless other changes are waiting to go: it goes with them.
  function write(next: string, now: boolean): void {
    const alone = now && (!unsaved() || underWay.current > 0)
    if (next !== latest.current.body) change({ body: next })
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

  async function discard(): Promise<void> {
    if (!await confirmBox({ title: tr('변경 버리기'), text: tr('저장하지 않은 변경을 버리고 서버에 저장된 내용을 볼까요?'), confirm: tr('버리기', [], 'changes'), danger: true })) return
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

  // The note goes, with what was typed in it: the last words are written down first, and nothing after them.
  async function letGo(): Promise<() => void> {
    await flush(); removing.current = true
    return () => { removing.current = false }
  }
  async function remove(): Promise<void> {
    if (!noteRef.current || busy) return
    setBusy(true)
    try { await trashNotes(accountUid, [noteId]) } finally { setBusy(false) }
  }

  // #150: the list row's menu acts on the open note through its editor (note-actions.tsx).
  const togglePinRef = useRef(togglePin), letGoRef = useRef(letGo)
  togglePinRef.current = togglePin; letGoRef.current = letGo
  useEffect(() => {
    const actions = { togglePin: () => togglePinRef.current(), letGo: () => letGoRef.current(), words: () => field.current ? pageWords(latest.current.title, field) : null, page: () => latest.current }
    openNoteActions.set(noteId, actions)
    return () => { if (openNoteActions.get(noteId) === actions) openNoteActions.delete(noteId) }
  }, [noteId])

  const allWords = (): string => pageWords(latest.current.title, field)
  const openMenu = (point: { x: number; y: number }): void => {
    const current = noteRef.current
    popupMenu.open(point, [
      { label: current?.pinned ? tr('고정 해제') : tr('고정'), icon: current?.pinned ? <PinOff size={18} /> : <Pin size={18} />, disabled: !current || current.pinned === null || busy, onSelect: () => { void togglePin() } },
      ...noteTextRows(accountUid, allWords, !loaded, () => setFinding(true), () => latest.current),
      row && moveNoteRow(accountUid, row),
      'separator',
      { label: tr('노트 삭제'), icon: <Trash2 size={18} />, danger: true, disabled: !current || busy, onSelect: () => { void remove() } }
    ])
  }

  const updated = shown ? positionTime(shown.updated) : null
  const status = saving ? tr('저장 중…') : unsent ? tr('저장하지 않은 변경이 있습니다') : '', created = shown?.created ? positionTime(shown.created) : null
  // #1183: out of the note, as the arrow of a narrow window goes; beside the list too, as a chat closes there. What is typed is saved on the way out, as ever.
  const swipe = useSwipeBack(box, () => controller.openNote(null))
  return <section ref={box} className="note-editor" aria-label={tr('노트')} onKeyDown={event => {
    if ((event.metaKey || event.ctrlKey) && !event.altKey && letterKey(event, 's')) { event.preventDefault(); void commit(true) }
  }}>
    <SwipeBack frames={swipe} />
    <header className={`top-bar${leftmost ? ' leftmost' : ''}`}>
      {oneColumn && <button className="icon-button" aria-label={tr('노트 목록으로')} onClick={() => controller.openNote(null)}><ArrowLeft size={20} /></button>}
      <NoteTools field={field} caret={caret} disabled={!loaded} />
      <span className="note-editor-status ellipsis" role="status">{status}</span>
      <button className="icon-button" aria-label={tr('노트 메뉴')} disabled={!note} onClick={event => openMenu(pointFor(event, event.currentTarget))}>{busy ? <Spinner size={18} /> : <EllipsisVertical size={20} />}</button>
    </header>
    {stale && <div className="note-editor-bar" role="status">
      <span>{tr('다른 곳에서 이 노트가 바뀌었습니다. 내 편집을 어떻게 할까요?')}</span>
      <button className="button flat" disabled={busy} onClick={() => { void keepMine() }}>{tr('내 편집 유지')}</button>
      <button className="button flat" disabled={busy} onClick={() => { void discard() }}>{tr('저장된 내용 보기')}</button>
    </div>}
    {finding && loaded && <NoteFind field={field} close={() => setFinding(false)} />}
    {!loaded && !list ? <div className="empty-main"><Spinner size={24} /></div>
      : list && !row && (loaded ? gone && !saving && !went && !unsaved() : list.rest !== 'loading') ? <div className="empty-main"><span className="service-pill">{tr('노트를 찾을 수 없습니다')}</span></div>
        : !loaded ? <div className="empty-main"><Spinner size={24} /></div>
          : notePaper({ accountUid, title, body, latest, heading, field, begin, change, write, caret: next => setCaret(was => was.shape === next.shape && was.look === next.look ? was : next),
            date: updated !== null && <p className="note-editor-date" title={created === null ? undefined : tr('{0} 작성', [fullTime(created)])}>{fullTime(updated)}</p> })}
  </section>
}
