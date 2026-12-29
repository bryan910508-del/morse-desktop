import { observeNoteCreation } from './space-note-creation-observation'
import { documents } from '../network/firestore-values'
import type { NoteCreationObservation } from '../../shared/space-note-creation'
import { noteCreationRequest, type NoteCreationPrepare, type NoteCreationSnapshot, type PendingNoteCreation, type NoteCreationAction } from '../../shared/space-note-creation'
import type { NoteCreationCommand } from '../storage/space-note-creation-table'
import { FirestoreReader, type ReadCredentials } from '../network/firestore-rpc'
import { NoteCreationFailure } from '../network/space-note-creation-write'
import { NoteCarry } from './note-carry'
import { tr } from '../../shared/i18n'
const queuedWords = (): string => tr('노트를 저장하는 중입니다. 연결되면 자동으로 저장합니다.')
export class NoteCreation {
  private closed = false
  private job: Promise<void> | null = null
  private abort: AbortController | null = null
  private observation: NoteCreationObservation | null = null
  private observationTimer: ReturnType<typeof setTimeout> | null = null
  private readonly carry = new NoteCarry(async () => {
    if (this.closed || this.job || this.value.status !== 'ready' || !this.onItsWay()) return false
    try { this.validate(true) } catch { return false } // resume() comes back with the connection and the lock.
    await this.run(signal => this.deliver(signal)); return this.onItsWay()
  })
  private value: NoteCreationSnapshot = { observation: null, canCheck: false, status: 'loading', busy: false, canSend: false, pending: null, message: '' }
  constructor(private readonly uid: string, private readonly auth: ReadCredentials, private readonly allowed: (network: boolean) => void,
    private readonly store: <T>(command: NoteCreationCommand, validate: () => void) => Promise<T>, private readonly changed: () => void,
    private readonly open: () => Pick<FirestoreReader, 'getDocument' | 'createSpaceNote' | 'close'> = () => new FirestoreReader(auth),
    private readonly made: (noteId: string) => void = () => {}) {}
  private onItsWay(): boolean { return !this.closed && (this.value.pending?.state === 'prepared' || this.value.pending?.state === 'submitted') }
  private validate(network = false): void { if (this.closed) throw new Error(tr('계정이 변경되었습니다.')); this.auth.signal.throwIfAborted(); this.allowed(network) }
  get snapshot(): NoteCreationSnapshot {
    let canSend = false
    if (this.value.status === 'ready' && !this.value.busy && this.value.pending?.state === 'prepared') { try { this.validate(true); canSend = true } catch { /* Local recovery remains available offline. */ } }
    let canCheck = false
    if (this.value.status === 'ready' && !this.value.busy && this.value.pending && ['submitted', 'confirmed', 'rejected'].includes(this.value.pending.state)) { try { this.validate(true); canCheck = true } catch { /* The old record is independent of current read access. */ } }
    const observation = canCheck && this.observation && Date.now() - this.observation.observedAt < 30000 ? { ...this.observation } : null
    return { ...this.value, observation, canCheck, canSend, pending: this.value.pending ? { ...this.value.pending } : null }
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
      this.value.status = 'error'; this.value.message = tr('앞에서 한 일을 아직 확인하고 있어요. 잠시 후 다시 시도해 주세요.'); throw error
    }).finally(() => { if (this.job === task) this.job = null; if (this.abort === abort) this.abort = null; this.value.busy = false; this.publish() })
    this.job = task; this.publish(); return task
  }
  refresh(): Promise<void> {
    return this.run(async signal => {
      const validate = (): void => { signal.throwIfAborted(); this.validate() }
      const pending = await this.store<PendingNoteCreation | null>({ kind: 'note-creation-read' }, validate)
      validate(); this.value.pending = pending; this.value.status = 'ready'
    }).then(() => { this.carry.resume() })
  }
  prepare(input: NoteCreationPrepare): Promise<void> {
    if (this.value.status !== 'ready' || this.value.pending) throw new Error(tr('이전 노트 저장 기록을 먼저 확인해 주세요.'))
    const request = noteCreationRequest({ ...input, ownerId: this.uid })
    return this.run(async signal => {
      const validate = (): void => { signal.throwIfAborted(); this.validate() }
      this.value.pending = await this.store<PendingNoteCreation>({ kind: 'note-creation-prepare', request }, validate)
      this.value.status = 'ready'
    })
  }
  action(action: NoteCreationAction): Promise<void> {
    const pending = this.value.pending
    if (this.value.status !== 'ready' || !pending || pending.id !== action.id || pending.state !== action.state || (action.action === 'send' && pending.state !== 'prepared') || (action.action === 'check' && !['submitted', 'confirmed', 'rejected'].includes(pending.state))) throw new Error(tr('최신 노트 저장 기록을 확인해 주세요.'))
    // #1079: written without a line, it is on its way as one whose line was lost: resume() sends it when the line is back.
    if (action.action === 'send') { this.validate(); try { this.validate(true) } catch { this.value.message = queuedWords(); this.publish(); return Promise.resolve() } }
    return this.run(async signal => {
      const validate = (): void => { signal.throwIfAborted(); this.validate() }
      if (action.action === 'check') {
        this.validate(true)
        const reader = new FirestoreReader(this.auth)
        const access = (): void => { validate(); this.validate(true); if (this.value.pending?.id !== pending.id || this.value.pending.state !== pending.state) throw new Error(tr('노트 저장 기록이 변경되었습니다.')) }
        try {
          const doc = await reader.getDocument(`${documents}/users/${this.uid}/spaceNotes/${pending.id}`, signal, access)
          access(); this.observation = observeNoteCreation(pending, doc)
        } catch {
          try { access(); this.observation = { outcome: 'unavailable', observedAt: Date.now() } }
          catch { /* The account, the place or the record changed meanwhile: nothing is told. */ }
        } finally { reader.close() }
        if (this.observation) this.observationTimer = setTimeout(() => { this.clearObservation(); this.publish() }, 30000)
        return
      }
      if (action.action === 'dismiss') {
        this.value.pending = await this.store<null>({ kind: 'note-creation-state', id: pending.id, expected: pending.state, state: 'dismissed' }, validate)
        return
      }
      await this.deliver(signal)
    }).then(() => { if (action.action === 'send' && this.onItsWay()) this.carry.later() })
  }
  // #742: one attempt. A note whose answer was lost stays «submitted», and is there or not: only what is not there goes, under its
  // one id, which the server takes once.
  private async deliver(signal: AbortSignal): Promise<void> {
    const pending = this.value.pending
    if (!pending) return
    const validate = (): void => { signal.throwIfAborted(); this.validate() }, online = (): void => { signal.throwIfAborted(); this.validate(true) }
    this.validate(true)
    const reader = this.open(), { state, ...request } = pending
    let outcome: 'confirmed' | 'rejected' | null = null
    try {
      const there = async (): Promise<boolean> => Boolean(await reader.getDocument(`${documents}/users/${this.uid}/spaceNotes/${pending.id}`, signal, online))
      if (state === 'prepared') this.value.pending = await this.store<PendingNoteCreation>({ kind: 'note-creation-state', id: pending.id, expected: 'prepared', state: 'submitted' }, validate)
      if (state === 'prepared' || !await there()) await reader.createSpaceNote(this.uid, request, signal, online).catch(async error => {
        if (!(error instanceof NoteCreationFailure && error.delivery === 'unknown' && error.answered && await there())) throw error
      })
      outcome = 'confirmed'
    } catch (error) {
      if (error instanceof NoteCreationFailure && error.delivery === 'refused') outcome = 'rejected'
      else if (this.value.pending?.state !== 'submitted') throw error // The record itself could not be written.
      else this.value.message = queuedWords()
    } finally { reader.close() }
    if (!outcome) return
    this.value.pending = await this.store<PendingNoteCreation>({ kind: 'note-creation-state', id: pending.id, expected: 'submitted', state: outcome }, validate)
    this.value.message = outcome === 'confirmed' ? tr('노트를 만들었습니다.') : tr('노트를 저장하지 못했습니다. 작성한 내용은 «새 노트»에 남아 있습니다.')
    if (outcome === 'confirmed') this.made(pending.id)
  }
  async close(): Promise<void> { this.closed = true; this.pause(); await this.job?.catch(() => {}); this.value.pending = null }
}
