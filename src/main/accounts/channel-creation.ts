import { observeChannelCreation } from './channel-creation-observation'
import { documents } from '../network/firestore-values'
import type { ChannelCreationObservation } from '../../shared/channel-creation'
import { channelCreationRequest, type ChannelCreationAction, type ChannelCreationOwner, type ChannelCreationPrepare, type ChannelCreationRequest, type ChannelCreationSnapshot, type PendingChannelCreation } from '../../shared/channel-creation'
import type { ChannelCreationCommand } from '../storage/channel-creation-table'
import { FirestoreReader, type ReadCredentials } from '../network/firestore-rpc'
import { ChannelCreationFailure } from '../network/channel-creation-write'
import { tr } from '../../shared/i18n'
export class ChannelCreation {
  private closed = false
  private job: Promise<void> | null = null
  private abort: AbortController | null = null
  private pending: PendingChannelCreation | null = null
  private status: ChannelCreationSnapshot['status'] = 'loading'
  private message = ''
  private observation: ChannelCreationObservation | null = null
  private observationTimer: ReturnType<typeof setTimeout> | null = null
  constructor(private readonly uid: string, private readonly auth: ReadCredentials, private readonly allowed: (network: boolean) => void,
    private readonly owner: () => ChannelCreationOwner,
    private readonly store: <T>(command: ChannelCreationCommand, validate: () => void) => Promise<T>, private readonly changed: () => void) {}
  private validate(network = false): void { if (this.closed) throw new Error(tr('계정이 변경되었습니다.')); this.auth.signal.throwIfAborted(); this.allowed(network) }
  private source(request: ChannelCreationRequest): void {
    this.validate(true)
    const current = channelCreationRequest({ id: request.id, name: request.name, description: request.description, ...this.owner() })
    if (JSON.stringify(current) !== JSON.stringify(channelCreationRequest(request))) throw new ChannelCreationFailure(false)
  }
  get snapshot(): ChannelCreationSnapshot {
    let canPrepare = false, canSend = false
    if (this.status === 'ready' && !this.job) {
      try { this.validate(true); this.owner(); canPrepare = !this.pending; if (this.pending?.state === 'prepared') { const { state: _state, ...request } = this.pending; this.source(request); canSend = true } } catch { /* Local records remain recoverable without current posting authority. */ }
    }
    let canCheck = false
    try { this.validate(true); canCheck = this.status === 'ready' && !this.job && Boolean(this.pending && ['submitted', 'confirmed'].includes(this.pending.state)) } catch { /* Current account metadata reads do not require the original profile version. */ }
    const observation = canCheck && this.observation && Date.now() - this.observation.observedAt < 30000 ? { ...this.observation } : null
    const p = this.pending
    // The owner photo URL and public key are wire caches, never renderer preview data.
    return { observation, canCheck, status: this.status, busy: Boolean(this.job), canPrepare, canSend, message: this.message,
      pending: p ? { id: p.id, name: p.name, description: p.description, state: p.state, ownerName: p.ownerInfo.displayName } : null }
  }
  private clearObservation(): void { this.observation = null; if (this.observationTimer) clearTimeout(this.observationTimer); this.observationTimer = null }
  pause(): void { this.abort?.abort(); this.clearObservation() }
  private publish(): void { if (!this.closed) this.changed() }
  private run(operation: (signal: AbortSignal) => Promise<void>): Promise<void> {
    this.validate()
    if (this.job) throw new Error(tr('진행 중인 채널 생성 작업을 확인해 주세요.'))
    this.clearObservation()
    const abort = new AbortController(); this.abort = abort; this.message = ''
    const task = Promise.resolve().then(() => operation(abort.signal)).catch(error => {
      this.status = 'error'; this.message = tr('앞에서 한 일을 아직 확인하고 있어요. 잠시 후 다시 시도해 주세요.'); throw error
    }).finally(() => { if (this.job === task) this.job = null; if (this.abort === abort) this.abort = null; this.publish() })
    this.job = task; this.publish(); return task
  }
  refresh(): Promise<void> {
    return this.run(async signal => {
      const validate = (): void => { signal.throwIfAborted(); this.validate() }
      const pending = await this.store<PendingChannelCreation | null>({ kind: 'channel-creation-read' }, validate)
      validate(); this.pending = pending; this.status = 'ready'
    })
  }
  prepare(input: ChannelCreationPrepare): Promise<void> {
    if (this.status !== 'ready' || this.pending) throw new Error(tr('이전 채널 생성 기록을 먼저 확인해 주세요.'))
    this.validate(true)
    const request = channelCreationRequest({ ...input, ...this.owner() })
    return this.run(async signal => {
      const validate = (): void => { signal.throwIfAborted(); this.source(request) }
      this.pending = await this.store<PendingChannelCreation>({ kind: 'channel-creation-prepare', request }, validate)
      this.status = 'ready'
    })
  }
  action(action: ChannelCreationAction): Promise<void> {
    const pending = this.pending
    if (this.status !== 'ready' || !pending || pending.id !== action.id || pending.state !== action.state || (action.action === 'send' && pending.state !== 'prepared') || (action.action === 'check' && !['submitted', 'confirmed'].includes(pending.state))) throw new Error(tr('최신 채널 생성 기록을 확인해 주세요.'))
    const { state: _state, ...request } = pending
    return this.run(async signal => {
      const validate = (): void => { signal.throwIfAborted(); this.validate() }
      if (action.action === 'check') {
        const access = (): void => { validate(); this.validate(true) }
        access()
        const reader = new FirestoreReader(this.auth)
        try {
          const doc = await reader.getDocument(`${documents}/channels/${pending.id}`, signal, access)
          access(); this.observation = observeChannelCreation(request, doc)
        } catch {
          try { access(); this.observation = { outcome: 'unavailable', discussion: 'unobserved', observedAt: Date.now() } }
          catch { /* The account, the place or the record changed meanwhile: nothing is told. */ }
        } finally { reader.close() }
        if (this.observation) this.observationTimer = setTimeout(() => { this.clearObservation(); this.publish() }, 30000)
        return
      }
      if (action.action === 'dismiss') {
        this.pending = await this.store<null>({ kind: 'channel-creation-state', id: pending.id, expected: pending.state, state: 'dismissed' }, validate)
        return
      }
      this.source(request)
      this.pending = await this.store<PendingChannelCreation>({ kind: 'channel-creation-state', id: pending.id, expected: 'prepared', state: 'submitted' }, validate)
      let outcome: 'confirmed' | 'rejected' | null = null, reader: FirestoreReader | null = null
      try {
        reader = new FirestoreReader(this.auth)
        await reader.createChannel(this.uid, request, signal, () => { validate(); this.source(request) })
        outcome = 'confirmed'
      } catch (error) {
        if (error instanceof ChannelCreationFailure && !error.uncertain) outcome = 'rejected'
      } finally { reader?.close() }
      if (outcome) {
        this.pending = await this.store<PendingChannelCreation>({ kind: 'channel-creation-state', id: pending.id, expected: 'submitted', state: outcome }, validate)
      }
    })
  }
  async close(): Promise<void> { this.closed = true; this.pause(); await this.job?.catch(() => {}); this.pending = null }
}
