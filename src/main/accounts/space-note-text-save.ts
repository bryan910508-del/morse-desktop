import { observeNoteTextSave } from './space-note-text-save-observation'
import { documents, documentVersion } from '../network/firestore-values'
import type { NoteTextSaveObservation } from '../../shared/space-note-text-save'
import { noteTextSaveRequest, type NoteTextSavePrepare, type NoteTextSaveSnapshot, type PendingNoteTextSave, type NoteTextSaveAction } from '../../shared/space-note-text-save'
import type { NoteTextSaveCommand } from '../storage/space-note-text-save-table'
import { FirestoreReader, type ReadCredentials } from '../network/firestore-rpc'
import { NoteTextSaveFailure } from '../network/space-note-text-save-write'
import { NoteCarry } from './note-carry'
import { tr } from '../../shared/i18n'
export class NoteTextSave {
  private closed = false
  private job: Promise<void> | null = null
  private abort: AbortController | null = null
  private observation: NoteTextSaveObservation | null = null
  private observationTimer: ReturnType<typeof setTimeout> | null = null
  private readonly carry = new NoteCarry(async () => {
    if (this.closed || this.cancelling || this.job || this.value.status !== 'ready' || !this.onItsWay()) return false
    try { this.validate(true) } catch { return false } // resume() comes back with the connection and the lock.
    await this.run(signal => this.deliver(signal)); return this.onItsWay()
  })
  private value: NoteTextSaveSnapshot = { observation: null, canCheck: false, status: 'loading', busy: false, canSend: false, pending: null, message: '' }
  constructor(private readonly uid: string, private readonly auth: ReadCredentials, private readonly allowed: (network: boolean) => void,
    private readonly store: <T>(command: NoteTextSaveCommand, validate: () => void) => Promise<T>, private readonly changed: () => void,
    private readonly open: () => Pick<FirestoreReader, 'getDocument' | 'saveSpaceNoteText' | 'close'> = () => new FirestoreReader(auth)) {}
  private onItsWay(): boolean { return !this.closed && (this.value.pending?.state === 'prepared' || this.value.pending?.state === 'submitted') }
  private validate(network = false): void { if (this.closed) throw new Error(tr('계정이 변경되었습니다.')); this.auth.signal.throwIfAborted(); this.allowed(network) }
  get snapshot(): NoteTextSaveSnapshot {
    let canSend = false
    if (this.value.status === 'ready' && !this.value.busy && this.value.pending?.state === 'prepared') { try { this.validate(true); canSend = true } catch { /* Local recovery remains available offline. */ } }
    let canCheck = false
    if (this.value.status === 'ready' && !this.value.busy && this.value.pending && ['submitted', 'confirmed', 'rejected'].includes(this.value.pending.state)) { try { this.validate(true); canCheck = true } catch { /* The old record is independent of current read access. */ } }
    const observation = canCheck && this.observation && Date.now() - this.observation.observedAt < 30000 ? { ...this.observation } : null
    return { ...this.value, observation, canCheck, canSend, pending: this.value.pending ? { ...this.value.pending, draft: { ...this.value.pending.draft } } : null }
  }
  private clearObservation(): void { this.observation = null; if (this.observationTimer) clearTimeout(this.observationTimer); this.observationTimer = null }
  pause(): void { this.abort?.abort(); this.clearObservation(); this.carry.pause() }
  // A record not read yet (the account connected under the lock) or whose store failed is read first; refresh() goes on from it.
  resume(): void { if (this.value.status === 'ready' || this.job) this.carry.resume(); else void (async () => this.refresh())().catch(() => {}) }
  private publish(): void { if (!this.closed) this.changed() }
  private run(operation: (signal: AbortSignal) => Promise<void>): Promise<void> {
    this.validate()
    if (this.job) throw new Error(tr('진행 중인 노트 저장 기록을 확인해 주세요.'))
    this.clearObservation()
    const abort = new AbortController(); this.abort = abort; this.value.busy = true; this.value.message = ''
    const task = Promise.resolve().then(() => operation(abort.signal)).catch(error => {
      this.value.status = 'error'; this.value.message = tr('노트 저장 기록을 다시 읽어 주세요. 응답이 불확실한 동안 새 저장을 준비하지 않습니다.'); throw error
    }).finally(() => { if (this.job === task) this.job = null; if (this.abort === abort) this.abort = null; this.value.busy = false; this.publish() })
    this.job = task; this.publish(); return task
  }
  refresh(): Promise<void> {
    return this.run(async signal => {
      const validate = (): void => { signal.throwIfAborted(); this.validate() }
      const pending = await this.store<PendingNoteTextSave | null>({ kind: 'note-text-save-read' }, validate)
      validate(); this.value.pending = pending; this.value.status = 'ready'
    }).then(() => { this.carry.resume() })
  }
  prepare(input: NoteTextSavePrepare): Promise<void> {
    if (this.value.status !== 'ready' || this.value.pending) throw new Error(tr('이전 노트 저장 기록을 먼저 확인해 주세요.'))
    const request = noteTextSaveRequest({ ...input, ownerId: this.uid })
    return this.run(async signal => {
      const validate = (): void => { signal.throwIfAborted(); this.validate() }
      this.value.pending = await this.store<PendingNoteTextSave>({ kind: 'note-text-save-prepare', request }, validate)
      this.value.status = 'ready'; this.value.message = tr('저장한 기기 편집 초안을 고정했습니다. 편집 시작 원문과 변경한 제목·본문을 확인한 뒤 노트에 반영해 주세요.')
    })
  }
  // «변경 버리기» while its save is on its way: this attempt stops first (as a post's, channel-post-creation.ts), then the record is closed, or
  // the save would bring the words back. What reached the server meanwhile is there.
  private cancelling = false
  private async cancel(id: string): Promise<void> {
    this.cancelling = true
    try {
      this.abort?.abort(); await this.job?.catch(() => {})
      if (this.value.status !== 'ready') await this.refresh()
      const pending = this.value.pending
      if (pending?.id === id) await this.action({ id, state: pending.state, action: 'dismiss' })
    } finally { this.cancelling = false }
  }
  action(action: NoteTextSaveAction): Promise<void> {
    const pending = this.value.pending
    if (action.action === 'dismiss' && this.job && pending?.id === action.id && this.onItsWay()) return this.cancel(pending.id)
    if (this.value.status !== 'ready' || !pending || pending.id !== action.id || pending.state !== action.state || (action.action === 'send' && pending.state !== 'prepared') || (action.action === 'check' && !['submitted', 'confirmed', 'rejected'].includes(pending.state))) throw new Error(tr('최신 노트 저장 기록을 확인해 주세요.'))
    return this.run(async signal => {
      const validate = (): void => { signal.throwIfAborted(); this.validate() }
      if (action.action === 'check') {
        this.validate(true)
        const reader = new FirestoreReader(this.auth)
        const access = (): void => { validate(); this.validate(true); if (this.value.pending?.id !== pending.id || this.value.pending.state !== pending.state) throw new Error(tr('노트 저장 기록이 변경되었습니다.')) }
        try {
          const doc = await reader.getDocument(`${documents}/users/${this.uid}/spaceNotes/${pending.noteId}`, signal, access)
          access(); this.observation = observeNoteTextSave(pending, doc)
        } catch {
          try { access(); this.observation = { outcome: 'unavailable', observedAt: Date.now(), message: tr('현재 노트 문서를 확인하지 못했습니다. 부재·삭제·거절로 판단하지 않습니다. 저장 기록과 초안을 유지합니다.') } }
          catch { this.value.message = tr('현재 계정과 조회 조건이 변경되어 결과를 표시하지 않습니다. 저장 기록은 유지합니다.') }
        } finally { reader.close() }
        if (this.observation) this.observationTimer = setTimeout(() => { this.clearObservation(); this.publish() }, 30000)
        return
      }
      if (action.action === 'dismiss') {
        this.value.pending = await this.store<null>({ kind: 'note-text-save-state', id: pending.id, expected: pending.state, state: 'dismissed' }, validate)
        this.value.message = tr('이 기기의 저장 기록을 닫았습니다. 서버 노트를 삭제하거나 시작된 요청을 취소하지 않습니다.'); return
      }
      await this.deliver(signal)
    }).then(() => { if (action.action === 'send' && this.onItsWay()) this.carry.later() })
  }
  // #742 · #743: one attempt. A save whose answer was lost is looked for first: the note still as it was takes it now, the note
  // with these words has it, and one that says something else was changed elsewhere (or is gone) — the words stay in the draft.
  private async deliver(signal: AbortSignal): Promise<void> {
    const pending = this.value.pending
    if (!pending) return
    const validate = (): void => { signal.throwIfAborted(); this.validate() }, online = (): void => { signal.throwIfAborted(); this.validate(true) }
    this.validate(true)
    const reader = this.open(), { state, ...request } = pending, { draft } = pending
    let saved: string | null = null, refused = false
    // Its version with these words; '' when it says something else or is gone; null when it is as it was.
    const look = async (): Promise<string | null> => {
      const doc = await reader.getDocument(`${documents}/users/${this.uid}/spaceNotes/${pending.noteId}`, signal, online), version = doc ? documentVersion(doc) : ''
      if (version === draft.baseVersion) return null
      return version && doc!.fields.title?.stringValue === draft.title && doc!.fields.body?.stringValue === draft.body ? version : ''
    }
    try {
      if (state === 'prepared') this.value.pending = await this.store<PendingNoteTextSave>({ kind: 'note-text-save-state', id: pending.id, expected: 'prepared', state: 'submitted' }, validate)
      const found = (state === 'submitted' ? await look() : null) ?? await reader.saveSpaceNoteText(this.uid, request, signal, online).catch(async error => {
        const now = error instanceof NoteTextSaveFailure && error.delivery === 'unknown' && error.answered ? await look() : null
        if (now === null) throw error
        return now
      })
      if (found) saved = found; else refused = true
    } catch (error) {
      if (error instanceof NoteTextSaveFailure && error.delivery === 'refused') refused = true
      else if (this.value.pending?.state !== 'submitted') throw error // The record itself could not be written.
      else this.value.message = tr('노트를 저장하는 중입니다. 연결되면 자동으로 저장합니다.')
    } finally { reader.close() }
    if (!saved && !refused) return
    this.value.pending = await this.store<PendingNoteTextSave>({ kind: 'note-text-save-state', id: pending.id, expected: 'submitted', ...(saved ? { state: 'confirmed', version: saved } : { state: 'rejected' }) }, validate)
    this.value.message = saved ? tr('노트를 저장했습니다.') : tr('노트를 저장하지 못했습니다. 편집 내용은 이 기기에 남아 있습니다.')
  }
  async close(): Promise<void> { this.closed = true; this.pause(); await this.job?.catch(() => {}); this.value.pending = null }
}
