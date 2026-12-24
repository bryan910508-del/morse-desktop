import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { NoteDraftRecord } from '../../../shared/space-note-drafts'
import { controller } from '../app/ui'
import { errorText } from '../app/format'
import { draftFlushers } from '../app/drafts'
import { DraftWriter } from '../app/channel-drafts'
import { createNote, queuedNoteText } from '../app/channel-publish'
import { Spinner, TextField } from '../ui/controls'
import { Box } from '../ui/layers'
import { reloadNotes } from './notes-state'
import { tr } from '../../../shared/i18n'

// #742: the words are kept on this device as they are typed, as a channel post's (channel-post-box.tsx): the box closed by a
// button, Esc, the lock or a quit opens again with them, and so does one whose note was refused.
function NewNoteBox({ accountUid, close }: { accountUid: string; close(): void }) {
  const [title, setTitle] = useState(''), [body, setBody] = useState('')
  const [loaded, setLoaded] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const latest = useRef({ title: '', body: '' }), dirty = useRef(false), timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const draftId = useRef<string | null>(null)
  const writer = useMemo(() => new DraftWriter<NoteDraftRecord>(
    async () => {
      if (draftId.current) return await window.morse.readNoteDraft(accountUid, { id: draftId.current })
      const kept = await window.morse.openNoteDraft(accountUid)
      // Typed in before the kept words came: they stay a note of their own.
      const record = dirty.current && (kept.title || kept.body) ? await window.morse.readNoteDraft(accountUid, { id: crypto.randomUUID() }) : kept
      draftId.current = record.id; return record
    },
    (expected, revision) => {
      if (!draftId.current) throw new Error('Note draft not open')
      return window.morse.saveNoteDraft(accountUid, { id: draftId.current, ...latest.current, pinned: false, expected, revision })
    }), [accountUid])
  const flush = useCallback(async (): Promise<void> => {
    clearTimeout(timer.current)
    if (!dirty.current) return
    dirty.current = false
    try { await writer.save() } catch (reason) { dirty.current = true; throw reason }
  }, [writer])
  useEffect(() => {
    let alive = true
    void writer.load().then(record => {
      if (!alive || dirty.current) return
      latest.current = { title: record.title, body: record.body }; setTitle(record.title); setBody(record.body)
    }).catch(() => {}).finally(() => { if (alive) setLoaded(true) })
    draftFlushers.add(flush)
    return () => { alive = false; draftFlushers.delete(flush); void flush().catch(() => {}) }
  }, [writer, flush])
  function change(next: { title?: string; body?: string }): void {
    latest.current = { ...latest.current, ...next }; dirty.current = true
    if (next.title !== undefined) setTitle(next.title)
    if (next.body !== undefined) setBody(next.body)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => { void flush().catch(() => {}) }, 400)
  }
  async function create(): Promise<void> {
    if (busy || !loaded || (!title.trim() && !body.trim())) return
    setBusy(true); setError('')
    const id = crypto.randomUUID()
    try {
      dirty.current = true // What is saved is what the box shows, also when nothing was typed since it was read back.
      await flush()
      const result = await createNote(accountUid, { draftId: draftId.current!, draftRevision: writer.revision!, ...latest.current, pinned: false }, id)
      close()
      controller.toast(result === 'done' ? tr('노트를 만들었습니다.') : queuedNoteText)
      if (result === 'done') await reloadNotes(accountUid, id)
    } catch (reason) { setError(errorText(reason, tr('노트를 만들지 못했습니다.'))); setBusy(false) }
  }
  return <Box title={tr('새 노트')} width={480} buttons={<>
    <button className="button flat" disabled={busy} onClick={close}>{tr('취소')}</button>
    <button className="button flat" disabled={busy || !loaded || (!title.trim() && !body.trim())} onClick={() => { void create() }}>{busy && <Spinner size={14} />}{tr('저장')}</button>
  </>}>
    <TextField label={tr('제목')} value={title} onChange={value => change({ title: value })} maxLength={200} autoFocus disabled={busy} />
    <TextField label={tr('내용')} value={body} onChange={value => change({ body: value })} maxLength={120000} multiline rows={10} disabled={busy} />
    {error && <p className="box-error" role="alert">{error}</p>}
  </Box>
}

export function showNewNoteBox(accountUid: string): void {
  controller.showLayer(close => <NewNoteBox accountUid={accountUid} close={close} />, { keepOnOutsideClick: true })
}
