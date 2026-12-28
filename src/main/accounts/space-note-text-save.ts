// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 7.3.1, 42f8a36d),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import { randomUUID } from 'node:crypto'
import type { NoteBase, NoteSaveResult, NoteTextSaveRequest } from '../../shared/space-note-text-save'
import type { NoteTextSaveBegun, NoteTextSaveCommand } from '../storage/space-note-text-save-table'
import { NoteTextSaveFailure } from '../network/space-note-text-save-write'
import { postRetryDelay } from './channel-post-creation'

export interface NoteSaveWay {
  online(): boolean
  // Writes title and text onto the version the edit began from, and tells the version the note has then.
  write(request: NoteTextSaveRequest, signal: AbortSignal): Promise<string>
  // The note as the server has it now; null when it is gone.
  read(noteId: string, signal: AbortSignal): Promise<NoteBase | null>
}
// How long words let go wait for their save to end, so that what the note is then is known.
const stopMs = 5000
interface Work { task: Promise<NoteSaveResult>; stop: AbortController }
// #360 (contracts/360-note-autosave.md): a note's device draft goes to the server by itself, as tdesktop's cloud draft does (history_widget.cpp
// :2340-2394 · :2564, apiwrap.cpp saveDraftsToCloud). Unlike a draft a note may be written elsewhere, so it goes only onto the version the edit began
// from. An answer that was lost is settled by reading the note, never by asking the person; the same text goes again until it is known, as a message
// goes again under its id. Saves of one note follow each other; the lock does not stop one, as it stops no message.
export class NoteTextSaves {
  private readonly over = new AbortController()
  private readonly jobs = new Map<string, Work>()
  private wake: ReturnType<typeof setTimeout> | null = null
  private attempt = 0
  constructor(private readonly uid: string, private readonly store: <T>(command: NoteTextSaveCommand) => Promise<T>, private readonly way: NoteSaveWay) {}
  save(noteId: string): Promise<NoteSaveResult> {
    const before = this.jobs.get(noteId), stop = before && !before.stop.signal.aborted ? before.stop : new AbortController(), signal = AbortSignal.any([this.over.signal, stop.signal])
    const run = (): Promise<NoteSaveResult> => this.run(noteId, signal)
    const work: Work = { stop, task: (before ? before.task.then(run, run) : run()).finally(() => { if (this.jobs.get(noteId) === work) this.jobs.delete(noteId) }) }
    this.jobs.set(noteId, work)
    return work.task
  }
  // The words are let go, or the note is deleted: a save on its way ends first — a few seconds for it, or it is broken off — and none goes again.
  // What reached the server meanwhile is there.
  async stop(noteId: string): Promise<void> {
    const work = this.jobs.get(noteId)
    if (work) {
      const ended = work.task.then(() => {}, () => {})
      if (this.way.online()) { let timer: ReturnType<typeof setTimeout> | undefined; await Promise.race([ended, new Promise<void>(resolve => { timer = setTimeout(resolve, stopMs) })]); clearTimeout(timer) }
      work.stop.abort(); await ended
    }
    await this.store({ kind: 'note-text-save-stop', noteId })
  }
  // At the start, and when the connection is back: every save still open.
  resume(): Promise<void> { this.attempt = 0; return this.again() }
  private async again(): Promise<void> {
    if (this.wake) clearTimeout(this.wake); this.wake = null
    if (this.over.signal.aborted) return
    try { for (const noteId of await this.store<string[]>({ kind: 'note-text-save-open' })) if (!this.jobs.has(noteId)) await this.save(noteId).catch(() => {}) }
    catch { /* The store is closing with the account. */ }
  }
  async close(): Promise<void> { this.over.abort(); if (this.wake) clearTimeout(this.wake); this.wake = null; await Promise.allSettled([...this.jobs.values()].map(work => work.task)) }
  private waiting(signal: AbortSignal): NoteSaveResult {
    if (!this.wake && !signal.aborted) { this.wake = setTimeout(() => { this.wake = null; void this.again() }, postRetryDelay(++this.attempt)); this.wake.unref?.() }
    return { outcome: 'waiting', base: null }
  }
  private async run(noteId: string, signal: AbortSignal): Promise<NoteSaveResult> {
    let saved: NoteBase | null = null
    for (let round = 0; round < 3; round++) {
      if (signal.aborted) break
      const { pending, base } = await this.store<NoteTextSaveBegun>({ kind: 'note-text-save-begin', id: randomUUID(), noteId })
      if (!pending) return saved ? { outcome: 'saved', base: saved } : { outcome: 'unchanged', base }
      if (!this.way.online()) return this.waiting(signal)
      const known = pending.state === 'submitted', { state: _state, ...request } = pending
      if (!known) await this.store({ kind: 'note-text-save-sent', id: request.id })
      const ended = await this.settle(request, known, signal)
      if (ended.outcome === 'saved') { saved = ended.base; if (!known) return ended; continue }
      if (ended.outcome !== 'unchanged') return ended
    }
    return saved ? { outcome: 'saved', base: saved } : this.waiting(signal)
  }
  // One save to its end. `known`: sent before this, its answer lost — read first. «unchanged» here: only the document's version moved; begun anew.
  private async settle(request: NoteTextSaveRequest, known: boolean, signal: AbortSignal): Promise<NoteSaveResult> {
    const end = (result: 'saved' | 'moved' | 'dropped', version: string | null = null): Promise<null> => this.store({ kind: 'note-text-save-end', id: request.id, result, version })
    const saved = async (version: string): Promise<NoteSaveResult> => { await end('saved', version); this.attempt = 0; return { outcome: 'saved', base: { version, title: request.draft.title, body: request.draft.body } } }
    for (let attempt = 0; attempt < 3 && !signal.aborted; attempt++) {
      let refused = false
      if (!known || attempt) {
        let version: string | null = null
        try { version = await this.way.write(request, signal) }
        catch (error) { if (!(error instanceof NoteTextSaveFailure)) throw error; refused = error.delivery === 'refused' }
        if (version) return saved(version)
      }
      let now: NoteBase | null
      try { now = await this.way.read(request.noteId, signal) } catch { return this.waiting(signal) }
      if (!now) { await end('dropped'); return { outcome: 'missing', base: null } }
      if (now.title === request.draft.title && now.body === request.draft.body) return saved(now.version)
      if (now.title !== request.draft.baseTitle || now.body !== request.draft.baseBody) { await end('dropped'); return { outcome: 'changed', base: null } }
      if (now.version !== request.draft.baseVersion) { await end('moved', now.version); return { outcome: 'unchanged', base: null } }
      if (refused && attempt === 2) { await end('dropped'); return { outcome: 'failed', base: null } }
    }
    return this.waiting(signal)
  }
}
