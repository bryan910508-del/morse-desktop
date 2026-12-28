import { ownStoryCollections } from '../network/own-story-document'
import { observeStoryRemoval } from './story-removal-observation'
import { documents } from '../network/firestore-values'
import type { StoryRemovalObservation } from '../../shared/story-removal'
import { storyRemovalRequest, type StoryRemovalPrepare, type StoryRemovalSnapshot, type PendingStoryRemoval, type StoryRemovalAction } from '../../shared/story-removal'
import type { StoryRemovalCommand } from '../storage/story-removal-table'
import { FirestoreReader, type ReadCredentials } from '../network/firestore-rpc'
import { StoryRemovalFailure } from '../network/story-removal-write'
import { tr } from '../../shared/i18n'
export class StoryRemoval {
  private closed = false
  private job: Promise<void> | null = null
  private abort: AbortController | null = null
  private observation: StoryRemovalObservation | null = null
  private observationTimer: ReturnType<typeof setTimeout> | null = null
  private value: StoryRemovalSnapshot = { observation: null, canCheck: false, status: 'loading', busy: false, canSend: false, pending: null, message: '' }
  constructor(private readonly uid: string, private readonly auth: ReadCredentials, private readonly allowed: (network: boolean) => void,
    private readonly source: (target: StoryRemovalPrepare) => { caption: string; mediaType: 'image' | 'video' | 'unknown'; expiresAt: number },
    private readonly store: <T>(command: StoryRemovalCommand, validate: () => void) => Promise<T>, private readonly changed: () => void) {}
  private validate(network = false): void { if (this.closed) throw new Error(tr('계정이 변경되었습니다.')); this.auth.signal.throwIfAborted(); this.allowed(network) }
  get snapshot(): StoryRemovalSnapshot {
    let canSend = false
    if (this.value.status === 'ready' && !this.value.busy && this.value.pending?.state === 'prepared') { try { this.validate(true); canSend = true } catch { /* Local recovery remains available offline. */ } }
    let canCheck = false
    if (this.value.status === 'ready' && !this.value.busy && this.value.pending && ['submitted', 'confirmed', 'rejected'].includes(this.value.pending.state)) { try { this.validate(true); canCheck = true } catch { /* Retained record does not imply current read access. */ } }
    const observation = canCheck && this.observation && Date.now() - this.observation.observedAt < 30000 ? { ...this.observation } : null
    return { ...this.value, observation, canCheck, canSend, pending: this.value.pending ? { ...this.value.pending } : null }
  }
  private clearObservation(): void { this.observation = null; if (this.observationTimer) clearTimeout(this.observationTimer); this.observationTimer = null }
  pause(): void { this.abort?.abort(); this.clearObservation() }
  private publish(): void { if (!this.closed) this.changed() }
  private run(operation: (signal: AbortSignal) => Promise<void>): Promise<void> {
    this.validate()
    if (this.job) throw new Error(tr('진행 중인 스토리 삭제 기록을 확인해 주세요.'))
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
      const pending = await this.store<PendingStoryRemoval | null>({ kind: 'story-removal-read' }, validate)
      validate(); this.value.pending = pending; this.value.status = 'ready'
    })
  }
  prepare(input: StoryRemovalPrepare): Promise<void> {
    if (this.value.status !== 'ready' || this.value.pending) throw new Error(tr('이전 스토리 삭제 기록을 먼저 확인해 주세요.'))
    const { id, storyId, privacy, version } = input
    const request = storyRemovalRequest({ id, storyId, privacy, version, ...this.source(input), ownerId: this.uid })
    return this.run(async signal => {
      const validate = (): void => { signal.throwIfAborted(); this.validate(true); this.source(input) }
      this.value.pending = await this.store<PendingStoryRemoval>({ kind: 'story-removal-prepare', request }, validate)
      this.value.status = 'ready'
    })
  }
  action(action: StoryRemovalAction): Promise<void> {
    const pending = this.value.pending
    if (this.value.status !== 'ready' || !pending || pending.id !== action.id || pending.state !== action.state || (action.action === 'send' && pending.state !== 'prepared') || (action.action === 'check' && !['submitted', 'confirmed', 'rejected'].includes(pending.state))) throw new Error(tr('최신 스토리 삭제 기록을 확인해 주세요.'))
    return this.run(async signal => {
      const validate = (): void => { signal.throwIfAborted(); this.validate() }
      if (action.action === 'check') {
        this.validate(true)
        const reader = new FirestoreReader(this.auth)
        const access = (): void => { validate(); this.validate(true); if (this.value.pending?.id !== pending.id || this.value.pending.state !== pending.state) throw new Error(tr('스토리 삭제 기록이 변경되었습니다.')) }
        try {
          const doc = await reader.getDocument(`${documents}/users/${this.uid}/${ownStoryCollections[pending.privacy]}/${pending.storyId}`, signal, access)
          access(); this.observation = observeStoryRemoval(pending, doc)
        } catch {
          try { access(); this.observation = { outcome: 'unavailable', observedAt: Date.now() } }
          catch { /* The account, the place or the record changed meanwhile: nothing is told. */ }
        } finally { reader.close() }
        if (this.observation) this.observationTimer = setTimeout(() => { this.clearObservation(); this.publish() }, 30000)
        return
      }
      if (action.action === 'dismiss') {
        this.value.pending = await this.store<null>({ kind: 'story-removal-state', id: pending.id, expected: pending.state, state: 'dismissed' }, validate)
        return
      }
      this.validate(true)
      this.value.pending = await this.store<PendingStoryRemoval>({ kind: 'story-removal-state', id: pending.id, expected: 'prepared', state: 'submitted' }, validate)
      let outcome: 'confirmed' | 'rejected' | null = null, reader: FirestoreReader | null = null
      try {
        reader = new FirestoreReader(this.auth)
        const { state: _state, ...request } = pending
        await reader.removeStory(this.uid, request, signal, () => { validate(); this.validate(true) })
        outcome = 'confirmed'
      } catch (error) {
        if (error instanceof StoryRemovalFailure && !error.uncertain) outcome = 'rejected'
      } finally { reader?.close() }
      if (outcome) {
        this.value.pending = await this.store<PendingStoryRemoval>({ kind: 'story-removal-state', id: pending.id, expected: 'submitted', state: outcome }, validate)
      }
    })
  }
  async close(): Promise<void> { this.closed = true; this.pause(); await this.job?.catch(() => {}); this.value.pending = null }
}
