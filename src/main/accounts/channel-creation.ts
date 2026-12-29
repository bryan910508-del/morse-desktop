import { observeChannelCreation } from './channel-creation-observation'
import { documents } from '../network/firestore-values'
import type { ChannelCreationObservation } from '../../shared/channel-creation'
import { channelCreationRequest, type ChannelCreationAction, type ChannelCreationOwner, type ChannelCreationPrepare, type ChannelCreationRequest, type ChannelCreationSnapshot, type MadeChannel, type PendingChannelCreation } from '../../shared/channel-creation'
import type { ChannelCreationCommand } from '../storage/channel-creation-table'
import { FirestoreReader, type ReadCredentials } from '../network/firestore-rpc'
import { ChannelCreationFailure } from '../network/channel-creation-write'
import { callMorseFunction, MorseCallableFailure, noSuchFunction, transientAnswers } from '../network/morse-callable'
import { ownChannels } from '../network/own-channels'
import { identifier } from '../../shared/validation'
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
    private readonly store: <T>(command: ChannelCreationCommand, validate: () => void) => Promise<T>, private readonly changed: () => void,
    private readonly commanded: () => Promise<boolean> = async () => false, private readonly call: typeof callMorseFunction = callMorseFunction) {}
  private validate(network = false): void { if (this.closed) throw new Error(tr('계정이 변경되었습니다.')); this.auth.signal.throwIfAborted(); this.allowed(network) }
  private source(request: ChannelCreationRequest): void {
    this.validate(true)
    const current = channelCreationRequest({ id: request.id, name: request.name, description: request.description, ...(request.joinPolicy ? { joinPolicy: request.joinPolicy } : {}), ...this.owner() })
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
  // #564: one command makes the channel. Null: it is made the way before (the switch is off, or the server has no such command). A press the server did not
  // answer keeps its record, also over a restart, and the next goes under the same request id whatever was written meanwhile: never two channels for one.
  // Telegram's channels.createChannel answers with the channel itself, too.
  async make(input: ChannelCreationPrepare): Promise<MadeChannel | null> {
    this.validate(true)
    if (this.job) await this.job.catch(() => {})
    if (this.status !== 'ready') await this.refresh()
    const waiting = this.pending?.command && this.pending.state === 'submitted' ? this.pending : null
    if (!waiting && ((this.pending && !this.pending.command) || !await this.commanded())) return null
    let made: MadeChannel | null = null, refusal: Error | null = null
    await this.run(async signal => {
      const validate = (): void => { signal.throwIfAborted(); this.validate() }
      const state = async (expected: PendingChannelCreation['state'], next: PendingChannelCreation['state'] | 'dismissed'): Promise<void> => {
        this.pending = await this.store<PendingChannelCreation | null>({ kind: 'channel-creation-state', id: this.pending!.id, expected, state: next }, validate)
      }
      // One that never left, or whose end was told, is nothing to wait for.
      if (!waiting && this.pending) await state(this.pending.state, 'dismissed')
      if (!waiting) {
        const request = channelCreationRequest({ ...input, ...this.owner(), command: true })
        this.pending = await this.store<PendingChannelCreation>({ kind: 'channel-creation-prepare', request }, validate)
        await state('prepared', 'submitted')
      }
      const requestId = this.pending!.id
      try {
        const answer = await this.call(this.auth, 'createMorseChannel', { requestId, name: input.name, description: input.description, type: 'private', joinPolicy: input.joinPolicy ?? 'open', chatMode: 'broadcast' },
          signal, { validate: () => { validate(); this.validate(true) }, timeout: 30000 })
        const channelId = identifier(answer.channelId), room = identifier(answer.discussionChatId), ownerId = identifier(answer.ownerId)
        if (ownerId !== channelId && ownerId !== this.uid) throw new MorseCallableFailure('unknown', 'UNKNOWN')
        ownChannels(this.uid).made(channelId, room, ownerId === channelId)
        made = { channelId, earlier: answer.created === false && Boolean(waiting) && (waiting!.name !== input.name || waiting!.description !== input.description || waiting!.joinPolicy !== input.joinPolicy) }
      } catch (error) {
        const none = noSuchFunction(error) || (error instanceof MorseCallableFailure && error.status === 'UNIMPLEMENTED')
        if (none) { await state('submitted', 'dismissed'); return }
        // Refused for good: that request has made nothing. Anything else leaves it open.
        if (error instanceof MorseCallableFailure && error.delivery === 'answered' && !transientAnswers.has(error.status)) {
          await state('submitted', 'dismissed'); refusal = new Error(tr('서버가 받지 않아 채널을 만들지 못했어요. 이름을 확인해 주세요.')); return
        }
        refusal = new Error(tr('지금은 할 수 없어요. 연결을 확인하고 잠시 후 다시 시도해 주세요.')); return
      }
      // The channel is there, whatever becomes of the record: the same request again would be answered with it.
      await state('submitted', 'confirmed').then(() => state('confirmed', 'dismissed')).catch(() => {})
    })
    if (refusal) throw refusal as Error
    return made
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
