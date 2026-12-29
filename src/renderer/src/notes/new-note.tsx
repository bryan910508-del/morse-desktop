import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, EllipsisVertical } from 'lucide-react'
import type { NoteDraftRecord } from '../../../shared/space-note-drafts'
import { sameNoteText, type NoteText } from '../../../shared/space-note-text-save'
import { letterKey } from '../../../shared/shortcuts'
import { tr } from '../../../shared/i18n'
import { DraftWriter } from '../app/channel-drafts'
import { createNote, queuedNoteText } from '../app/channel-publish'
import { draftFlushers, trackWrite } from '../app/drafts'
import { errorText } from '../app/format'
import { useShortcut } from '../app/shortcuts'
import { desktop, useDesktop } from '../app/store'
import { controller, ui } from '../app/ui'
import { SwipeBack, useSwipeBack } from '../history/use-swipe'
import { Spinner } from '../ui/controls'
import { pointFor, popupMenu } from '../ui/popup-menu'
import { NoteFind, NoteTools } from './note-bar'
import { carryNote } from './note-editor'
import type { NoteCaret, NoteFieldHandle } from './note-field'
import { useNotesPlace } from './note-folders'
import { notePaper, pageWords, titleCaret } from './note-paper'
import { noteTextRows } from './note-actions'
import '../styles/notes.css'

// #1148 (user 12-28: «아이폰 노트랑 최대한 비슷하게»): a new note is written on the page itself, and becomes one of the notes by itself — when it is left, the
// window goes behind, the app quits or nothing is typed for 14 s, as an edited one is sent (note-editor.tsx). It has no id until then: its page is «+…».
// #742: until it is a note its words are kept on this device as they are typed, and a new page opens with them.
const draftMs = 400, idleMs = 14000, quitMs = 3000, restMs = 700
const unwritten = (reason: unknown): void => { controller.toast(errorText(reason, tr('편집 내용을 기기에 저장하지 못했습니다.')), 'error') }
export const isNewNote = (noteId: string): boolean => noteId.startsWith('+')
export function openNewNote(): void { controller.openNote(`+${crypto.randomUUID()}`) }
// The page left last: its words are on their way before the next page asks for what was left unwritten.
let leaving: Promise<unknown> = Promise.resolve()
// A page that became a note while the lock was over it opens as that note.
const became = new Map<string, string>()

export function NewNote({ accountUid, pageId, oneColumn, leftmost }: { accountUid: string; pageId: string; oneColumn: boolean; leftmost: boolean }) {
  const place = useNotesPlace(accountUid).folderId, folder = useRef(place)
  const [title, setTitle] = useState(''), [body, setBody] = useState(''), [loaded, setLoaded] = useState(false), [saving, setSaving] = useState(false)
  const latest = useRef<NoteText>({ title: '', body: '' }), dirty = useRef(false), timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined), idle = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const heading = useRef<HTMLInputElement>(null), field = useRef<NoteFieldHandle>(null)
  const [caret, setCaret] = useState<NoteCaret>({ shape: 'body', look: 0 }), [finding, setFinding] = useState(false)
  // The note these words became, and the words it was made of. `going`: its id from the moment it is being made. What is written on belongs to that note alone
  // (main keeps it as the note's own unsaved words, storage/space-note-edit-drafts.ts, and sends it once the note is there): the new page's draft never has it too.
  const [made, setMadeState] = useState<string | null>(became.get(pageId) ?? null), madeRef = useRef(made), sent = useRef<NoteText | null>(null), making = useRef<Promise<void> | null>(null), going = useRef<string | null>(null)
  const setMade = (id: string | null): void => { madeRef.current = id; if (id) became.set(pageId, id); else became.delete(pageId); setMadeState(id) }
  const left = useRef(false), handed = useRef(false), typed = useRef(0), draftId = useRef<string | null>(null), writing = useRef(0)
  const writer = useMemo(() => new DraftWriter<NoteDraftRecord>(
    async () => {
      if (draftId.current) return await window.morse.readNoteDraft(accountUid, { id: draftId.current })
      const found = await window.morse.openNoteDraft(accountUid)
      // Typed in before the kept words came: they stay a note of their own.
      const record = dirty.current && (found.title || found.body) ? await window.morse.readNoteDraft(accountUid, { id: crypto.randomUUID() }) : found
      draftId.current = record.id; return record
    },
    (expected, revision) => {
      if (!draftId.current) throw new Error('Note draft not open')
      return window.morse.saveNoteDraft(accountUid, { id: draftId.current, ...latest.current, pinned: false, expected, revision })
    }), [accountUid])
  const flush = useCallback(async (): Promise<void> => {
    clearTimeout(timer.current)
    if (!dirty.current) return
    dirty.current = false; writing.current++
    const id = going.current, base = sent.current
    try { if (id && base) await trackWrite(window.morse.carryNewNote(accountUid, { noteId: id, base, words: latest.current })); else await writer.save() }
    catch (reason) {
      dirty.current = true
      if (id && !madeRef.current) return // Not taken up yet: written down once it is known what became of it (commit).
      throw reason
    } finally { writing.current-- }
  }, [accountUid, writer])
  // What was written on goes to the server too; without a line, or before the note is there, main sends it when it can.
  const goOn = useCallback(async (): Promise<void> => {
    await flush()
    const id = madeRef.current
    if (!id || !sent.current || sameNoteText(sent.current, latest.current)) return
    const { outcome, base } = await window.morse.saveSpaceNoteText(accountUid, id)
    if (outcome === 'saved' && base && madeRef.current === id) sent.current = { title: base.title, body: base.body }
  }, [accountUid, flush])

  // `asked`: ⌘S. One that goes by itself waits for the line, and for the note before it; one that is left goes in any case, and main sends it once it can.
  const commit = useCallback((why: 'left' | 'asked' | 'rest'): Promise<void> => {
    clearTimeout(idle.current)
    if (making.current) { void flush().catch(() => {}); return making.current }
    const words = latest.current, before = desktop.value?.noteCreation?.pending?.state
    // Under the lock nothing is made (main refuses it, and that said the note was not saved): the words are written down, and the page opens again with them.
    if (madeRef.current) return goOn()
    if (desktop.value?.appLock?.locked || (!words.title.trim() && !words.body.trim())) return flush()
    if (why === 'rest' && ((desktop.value?.link ?? 'ready') !== 'ready' || before === 'prepared' || before === 'submitted')) return flush()
    const id = crypto.randomUUID()
    const task = (async () => {
      setSaving(true)
      try {
        dirty.current = true // What is saved is what the page shows, also when nothing was typed since it was read back.
        await flush()
        const content = { ...latest.current }, folderId = folder.current && desktop.value?.spaceNotes?.folders.some(item => item.id === folder.current) ? folder.current : null
        sent.current = content; going.current = id
        const result = await createNote(accountUid, { draftId: draftId.current!, draftRevision: writer.revision!, ...content, pinned: false, ...(folderId ? { folderId } : {}) }, id)
        if (result === 'queued' && left.current) controller.toast(queuedNoteText)
        setMade(id)
      } catch (reason) {
        const pending = desktop.value?.noteCreation?.pending
        // On its way all the same: it is that note.
        if (pending?.id === id && pending.state !== 'rejected') setMade(id)
        else controller.toast(errorText(reason, tr('노트를 저장하지 못했습니다.')), 'error')
      }
      if (!madeRef.current) { if (!sameNoteText(sent.current ?? latest.current, latest.current)) dirty.current = true; sent.current = null; going.current = null }
      setSaving(false)
      await goOn().catch(reason => { if (left.current && dirty.current) unwritten(reason) })
    })().finally(() => { making.current = null })
    making.current = task; return task
  }, [accountUid, writer, flush, goOn])

  // One the server refused has its words back in its draft, whole (storage/space-note-creation-table.ts; channel-publish.ts says so), and is a page again.
  const refused = useDesktop(state => { const pending = state?.noteCreation?.pending; return Boolean(made && pending?.id === made && pending.state === 'rejected') })
  useEffect(() => { if (refused) { sent.current = null; going.current = null; draftId.current = desktop.value?.noteCreation?.pending?.draftId ?? draftId.current; setMade(null) } }, [refused])
  // It is among the notes: it goes on there, under the person's hands — not in the middle of a word.
  const there = useDesktop(state => Boolean(made && state?.spaceNotes?.rows.some(row => row.id === made)))
  useEffect(() => {
    if (!there || !made) return
    let wait: ReturnType<typeof setTimeout>, over = false
    const hand = (): void => {
      const rest = typed.current + restMs - performance.now()
      if (making.current || writing.current || rest > 0) { wait = setTimeout(hand, Math.max(50, rest)); return }
      if (over || left.current || ui().noteId !== pageId) return
      // The note opens with these words from the device: they are written down first, and one that could not be is tried again.
      if (dirty.current) { void flush().then(hand, () => { wait = setTimeout(hand, restMs) }); return }
      const inTitle = document.activeElement === heading.current ? heading.current?.selectionStart ?? null : null
      carryNote({ noteId: made, offset: field.current?.caret() ?? null, title: inTitle })
      clearTimeout(timer.current); clearTimeout(idle.current); handed.current = true
      controller.openNote(made)
    }
    hand()
    return () => { over = true; clearTimeout(wait) }
  }, [there, made])

  useEffect(() => {
    let alive = true
    left.current = false
    if (madeRef.current) { controller.openNote(madeRef.current); return }
    void Promise.race([leaving, new Promise(resolve => { setTimeout(resolve, quitMs) })]).then(() => writer.load()).then(record => {
      if (!alive || dirty.current) return
      latest.current = { title: record.title, body: record.body }; setTitle(record.title); setBody(record.body)
    }).catch(() => {}).finally(() => { if (alive) setLoaded(true) })
    const quit = async (): Promise<void> => { await flush(); if (dirty.current) await writer.save().catch(() => {}) // Its note not begun yet: whole in the draft.
      await Promise.race([commit('left'), new Promise<void>(resolve => { setTimeout(resolve, quitMs) })]) }
    const behind = (): void => { void commit('rest').catch(() => {}) }
    draftFlushers.add(quit); window.addEventListener('blur', behind)
    return () => {
      alive = false; left.current = true; draftFlushers.delete(quit); window.removeEventListener('blur', behind)
      if (!handed.current) leaving = commit('left').catch(reason => { if (madeRef.current && dirty.current) unwritten(reason) })
    }
  }, [writer, flush, commit])
  useEffect(() => { if (!loaded) return; if (latest.current.title || latest.current.body) field.current?.focus('end'); else titleCaret(heading) }, [loaded])
  useShortcut(20, command => { if (command !== 'find-message' || !loaded) return false; setFinding(true); return true })

  function change(next: Partial<NoteText>): void {
    latest.current = { ...latest.current, ...next }; dirty.current = true; typed.current = performance.now()
    if (next.title !== undefined) setTitle(next.title)
    if (next.body !== undefined) setBody(next.body)
    clearTimeout(timer.current); clearTimeout(idle.current)
    timer.current = setTimeout(() => { void flush().catch(unwritten) }, draftMs)
    idle.current = setTimeout(() => { void commit('rest').catch(() => {}) }, idleMs)
  }
  // #1183: as out of a note (note-editor.tsx).
  const box = useRef<HTMLElement>(null), swipe = useSwipeBack(box, () => controller.openNote(null))
  return <section ref={box} className="note-editor" aria-label={tr('새 노트')} onKeyDown={event => {
    if ((event.metaKey || event.ctrlKey) && !event.altKey && letterKey(event, 's')) { event.preventDefault(); void commit('asked').catch(() => {}) }
  }}>
    <SwipeBack frames={swipe} />
    <header className={`top-bar${leftmost ? ' leftmost' : ''}`}>
      {oneColumn && <button className="icon-button" aria-label={tr('노트 목록으로')} onClick={() => controller.openNote(null)}><ArrowLeft size={20} /></button>}
      <NoteTools field={field} caret={caret} disabled={!loaded} />
      <span className="note-editor-status ellipsis" role="status">{saving ? tr('저장 중…') : ''}</span>
      <button className="icon-button" aria-label={tr('노트 메뉴')} disabled={!loaded} onClick={event => popupMenu.open(pointFor(event, event.currentTarget), noteTextRows(accountUid, () => pageWords(latest.current.title, field), false, () => setFinding(true), () => latest.current))}><EllipsisVertical size={20} /></button>
    </header>
    {finding && loaded && <NoteFind field={field} close={() => setFinding(false)} />}
    {!loaded ? <div className="empty-main"><Spinner size={24} /></div>
      : notePaper({ accountUid, title, body, latest, heading, field, change, write: next => { if (next !== latest.current.body) change({ body: next }) },
        caret: next => setCaret(was => was.shape === next.shape && was.look === next.look ? was : next) })}
  </section>
}
