import type { DiscussionJoinAction, DiscussionJoinRequest, DiscussionJoinSnapshot, DiscussionJoinState, PendingDiscussionJoin } from '../../shared/channel-discussion-join'
import type { DiscussionJoinCommand } from '../storage/channel-discussion-join-table'
import { joinDiscussion } from '../network/channel-discussion-join'
import { ChannelAccessFailure } from '../network/channel-access-write'
import { FirestoreReader, type ReadCredentials } from '../network/firestore-rpc'
import { decodeDialog, documents, ReadFailure, stringField } from '../network/firestore-values'
import { tr } from '../../shared/i18n'
export class ChannelDiscussionJoin {
  private closed = false
  private job: Promise<void> | null = null
  private abort: AbortController | null = null
  private value: DiscussionJoinSnapshot = { status: 'loading', busy: false, canSend: false, pending: null, message: '' }
  constructor(private readonly uid: string, private readonly auth: ReadCredentials, private readonly allowed: () => void,
    private readonly source: (request: DiscussionJoinRequest) => void,
    private readonly store: <T>(command: DiscussionJoinCommand, validate?: () => void) => Promise<T>, private readonly changed: () => void,
    private readonly reader: () => Pick<FirestoreReader, 'getDocument' | 'close'> = () => new FirestoreReader(auth)) {}
  get snapshot(): DiscussionJoinSnapshot {
    let canSend = false
    if (this.value.status === 'ready' && !this.value.busy && this.value.pending?.state === 'prepared') {
      try { this.validate(); this.source(this.value.pending); canSend = true } catch { /* Preserve a stale preparation for explicit dismissal. */ }
    }
    return { ...this.value, canSend, pending: this.value.pending ? { ...this.value.pending } : null }
  }
  pause(): void { this.abort?.abort() }
  private validate(): void { if (this.closed) throw new Error(tr('계정이 변경되었습니다.')); this.auth.signal.throwIfAborted(); this.allowed() }
  private publish(): void { if (!this.closed) this.changed() }
  private run(operation: (signal: AbortSignal) => Promise<void>): Promise<void> {
    this.validate()
    if (this.job) throw new Error(tr('진행 중인 토론방 참여 작업을 마쳐 주세요.'))
    const abort = new AbortController(); this.abort = abort; this.value.busy = true; this.value.message = ''; this.value.observation = null
    const task = Promise.resolve().then(() => operation(abort.signal)).catch(error => {
      this.value.status = 'error'; this.value.message = tr('앞에서 한 일을 아직 확인하고 있어요. 잠시 후 다시 시도해 주세요.'); throw error
    }).finally(() => { if (this.job === task) this.job = null; if (this.abort === abort) this.abort = null; this.value.busy = false; this.publish() })
    this.job = task; this.publish(); return task
  }
  // async: a locked screen or a job still ending rejects instead of throwing into AccountSession.setConnection.
  async refresh(): Promise<void> {
    return this.run(async signal => {
      const validate = (): void => { signal.throwIfAborted(); this.validate() }
      const pending = await this.store<PendingDiscussionJoin | null>({ kind: 'discussion-join-read' }, validate)
      validate(); this.value.pending = pending; this.value.status = 'ready'
    })
  }
  prepare(request: DiscussionJoinRequest): Promise<void> {
    if (this.value.status !== 'ready' || this.value.pending) throw new Error(tr('이전 토론방 참여 기록을 먼저 확인해 주세요.'))
    this.source(request)
    return this.run(async signal => {
      const validate = (): void => { signal.throwIfAborted(); this.validate(); this.source(request) }
      this.value.pending = await this.store<PendingDiscussionJoin>({ kind: 'discussion-join-prepare', request }, validate)
      this.value.status = 'ready'
    })
  }
  action(action: DiscussionJoinAction): Promise<void> {
    const pending = this.value.pending
    if (this.value.status !== 'ready' || !pending || pending.id !== action.id || pending.state !== action.state) throw new Error(tr('최신 토론방 참여 기록을 확인해 주세요.'))
    if (action.action === 'send' && pending.state !== 'prepared') throw new Error(tr('이미 제출한 참여 요청은 다시 보내지 않습니다.'))
    if (action.action === 'check' && !['submitted', 'confirmed'].includes(pending.state)) throw new Error(tr('제출한 참여 기록을 선택해 주세요.'))
    return this.run(async signal => {
      const validate = (): void => { signal.throwIfAborted(); this.validate() }
      const state = async (expected: DiscussionJoinState, next: DiscussionJoinState | 'dismissed'): Promise<void> => {
        this.value.pending = await this.store<PendingDiscussionJoin | null>({ kind: 'discussion-join-state', id: pending.id, expected, state: next }, validate)
      }
      if (action.action === 'dismiss') {
        await state(pending.state, 'dismissed'); return
      }
      if (action.action === 'send') {
        this.source(pending)
        await state('prepared', 'submitted')
        let outcome: 'confirmed' | 'rejected' | null = null, full = false
        try {
          await joinDiscussion(this.auth, this.uid, pending, signal, () => { validate(); this.source(pending) })
          outcome = 'confirmed'
        } catch (error) {
          if (error instanceof ChannelAccessFailure && !error.uncertain) { outcome = 'rejected'; full = error.discussionFull }
        }
        if (outcome) {
          await state('submitted', outcome)
          // B581 §4: a discussion at its cap says so; the channel's posts keep coming.
          if (full) this.value.message = tr('이 토론방은 인원이 다 찼어요. 채널 글은 계속 받아볼 수 있어요.')
        }
        return
      }
      const reader = this.reader()
      let outcome: 'joined' | 'absent' | 'unavailable' = 'unavailable'
      try {
        const doc = await reader.getDocument(`${documents}/chats/${pending.chatId}`, signal)
        validate()
        if (!doc || doc.name !== `${documents}/chats/${pending.chatId}` || doc.fields.isChannelDiscussion?.booleanValue !== true || stringField(doc.fields, 'channelId', 160) !== pending.channelId) throw new Error('Discussion scope unavailable')
        const chat = decodeDialog(doc, this.uid).summary
        if (chat.id !== pending.chatId || chat.kind !== 'group' || !chat.participantUids.includes(this.uid)) throw new Error('Current participation unavailable')
        outcome = 'joined'
      } catch (error) {
        // Only the people in a discussion may read it.
        if (error instanceof ReadFailure && error.reason === 'PERMISSION_DENIED') outcome = 'absent'
      } finally { reader.close() }
      validate(); this.value.observation = { outcome, observedAt: Date.now() }
    })
  }
  async close(): Promise<void> { this.closed = true; this.pause(); await this.job?.catch(() => {}); this.value.pending = null }
}
