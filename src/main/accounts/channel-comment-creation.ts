import type { CommentReplyTarget } from '../../shared/channel-comment-drafts'
import { documents, ReadFailure, stringField } from '../network/firestore-values'
import { commentCreationRequest, type CommentCreationAction, type CommentCreationPrepare, type CommentCreationRequest, type CommentCreationSnapshot, type CommentCreationState, type PendingCommentCreation } from '../../shared/channel-comment-creation'
import type { CommentCreationCommand } from '../storage/channel-comment-creation-table'
import { DeliveryCommandFailure } from '../storage/delivery-client'
import { FirestoreReader, type ReadCredentials } from '../network/firestore-rpc'
import { ChannelCommentCreationFailure } from '../network/channel-comment-creation-write'
import type { FirestoreDocument } from '../network/firestore-values'
import { channelPostRevision } from '../media/channel-post-media-document'
import { postRetryDelay } from './channel-post-creation'
import { channelVoiceOf, type ChannelVoice } from './channel-comments'
import { tr } from '../../shared/i18n'
import { recordConnectionStep, recordRetry } from '../platform/connection-diagnostics'

// As a post (channel-post-creation.ts): a comment on its way goes again by itself — what never left when the connection
// is back, and one whose outcome is unknown is looked for and sent again under the same id if it is not there (the
// write creates the comment only while its id is free, so it cannot be posted twice). Before it goes again it is
// brought up to date with the post's revision. Since B373 S2 it raises no count: the server counts the comments.
// #363 (iOS MorseChannelOperationQueue, Android AccountChannelCommentCreates): as many as are written wait here, also with the connection down, and are
// shown in their post's list at once. One post's comments go in order; one that has to wait never holds another post's. One the server refuses keeps its
// words here until the person takes them back, sends it again or deletes it.
type Ended = 'confirmed' | 'rejected' | 'retired'
type Attempt = Ended | 'retry'
const request = (pending: PendingCommentCreation): CommentCreationRequest => { const { state: _state, ...value } = pending; return value }
const waits = (pending: PendingCommentCreation): boolean => pending.state === 'prepared' || pending.state === 'submitted'
const place = (pending: PendingCommentCreation): string => `${pending.channelId}/${pending.postId}`
// A comment just posted stays in its list for this long (as channelOperationSettleMs): the server's own copy comes a moment later.
export const postedCommentMs = 10000

export class ChannelCommentCreation {
  private closed = false
  private status: 'loading' | 'ready' | 'error' = 'loading'
  private rows: PendingCommentCreation[] = []
  private posted: PendingCommentCreation[] = []
  private readonly timers = new Set<ReturnType<typeof setTimeout>>()
  // Deleted by the person: not shown and not sent, while its record is being closed.
  private readonly dropped = new Set<string>()
  private carrying: string | null = null
  private reading: Promise<void> | null = null
  private job: Promise<void> | null = null
  private abort: AbortController | null = null
  private attempt = 0
  // The step that failed last and why, for connection-check.log.
  private failed: { stage: string; error: unknown } = { stage: '', error: null }
  private wake: ReturnType<typeof setTimeout> | null = null
  // The comment is on the server (session.ts: the open list looks at it).
  written: (pending: PendingCommentCreation) => void = () => {}
  // One the person deleted here that the server has, or may have: it is deleted there too.
  removed: (pending: PendingCommentCreation) => void = () => {}
  constructor(private readonly uid: string, private readonly auth: ReadCredentials, private readonly allowed: (network: boolean) => void,
    private readonly post: (target: CommentCreationPrepare) => FirestoreDocument,
    private readonly author: () => Pick<CommentCreationRequest, 'authorId' | 'authorName' | 'authorPhotoURL' | 'profileVersion'>,
    private readonly parent: (target: CommentCreationPrepare, parent: CommentReplyTarget) => string,
    private readonly store: <T>(command: CommentCreationCommand, validate: () => void) => Promise<T>, private readonly changed: () => void,
    // The reads and the write, over Firestore; a test gives its own.
    private readonly open: () => Pick<FirestoreReader, 'getDocument' | 'createChannelComment' | 'close'> = () => new FirestoreReader(auth),
    // The channel's document while this device holds it; else it is read when the comment goes (current).
    private readonly channel: (target: CommentCreationPrepare) => FirestoreDocument | null = () => null) {}
  // #447: what the channel's owner writes is the channel's — its name, no picture — so the document keeps nothing personal.
  private signed(voice: ChannelVoice | null): ReturnType<typeof this.author> {
    const author = this.author()
    return voice?.ownerId === this.uid ? { ...author, authorName: voice.name, authorPhotoURL: null } : author
  }
  private validate(network = false): void { if (this.closed) throw new Error(tr('계정이 변경되었습니다.')); this.auth.signal.throwIfAborted(); this.allowed(network) }
  private get shown(): PendingCommentCreation[] { return [...this.posted, ...this.rows].filter(row => !this.dropped.has(row.id)) }
  get snapshot(): CommentCreationSnapshot {
    return { items: this.shown.map(({ id, channelId, postId, text, parent, state }) => ({ id, channelId, postId, text, ...(parent ? { parent: { ...parent } } : {}), state })) }
  }
  // Those of one post, as its list draws them after the ones the server has (channel-comments.ts).
  waiting(channelId: string, postId: string): PendingCommentCreation[] { return this.shown.filter(row => row.channelId === channelId && row.postId === postId) }
  private unschedule(): void { if (this.wake) clearTimeout(this.wake); this.wake = null }
  private publish(): void { if (!this.closed) this.changed() }
  // The connection went: what is in flight stops, and the comments wait as they are for resume().
  pause(): void { this.abort?.abort(); this.unschedule() }
  // The connection is back: what is still on its way goes at once.
  // A record not read yet (the account connected under the lock) or whose store failed is read first; refresh() goes on from it.
  resume(): void { this.attempt = 0; this.unschedule(); if (this.status === 'ready' || this.job) this.kick(); else void (async () => this.refresh())().catch(() => {}) }
  refresh(): Promise<void> {
    this.validate()
    return this.reading ??= this.read().finally(() => { this.reading = null; this.publish(); this.kick() })
  }
  private async read(): Promise<void> {
    try {
      const rows = await this.store<PendingCommentCreation[]>({ kind: 'comment-creation-list' }, () => this.validate())
      // Posted by a version before #363, which closed its record in a second step.
      for (const row of rows.filter(row => row.state === 'confirmed')) await this.store({ kind: 'comment-creation-state', id: row.id, expected: 'confirmed', state: 'dismissed' }, () => this.validate())
      this.rows = rows.filter(row => row.state !== 'confirmed'); this.status = 'ready'
    } catch (error) { this.status = 'error'; throw error }
    // Deleted here while the sending of it broke off.
    for (const id of [...this.dropped]) await this.drop(id).catch(() => {})
  }
  // The device has it once this returns; it goes by itself.
  async prepare(input: CommentCreationPrepare): Promise<void> {
    this.validate()
    const post = this.post(input), fixed = commentCreationRequest({ ...input, ...this.signed(channelVoiceOf(this.channel(input))), postRevision: channelPostRevision(post), ...(input.parent ? { parentAuthorName: this.parent(input, input.parent) } : {}) })
    if (this.status !== 'ready') await this.refresh()
    try { const row = await this.store<PendingCommentCreation>({ kind: 'comment-creation-prepare', request: fixed }, () => this.validate()); this.rows = [...this.rows, row] }
    catch (error) {
      if (error instanceof DeliveryCommandFailure && error.code === 'capacity') throw new Error(tr('처리 중인 채널 작업이 너무 많습니다. 잠시 뒤 다시 시도해 주세요.'))
      throw error
    }
    this.publish(); this.now()
  }
  async action(action: CommentCreationAction): Promise<void> {
    this.validate()
    const row = [...this.rows, ...this.posted].find(item => item.id === action.id)
    if (!row || this.dropped.has(row.id)) return
    if (action.action === 'retry') { if (row.state === 'rejected') { await this.move(row, 'prepared', () => this.validate()); this.now() } return }
    this.dropped.add(row.id); this.publish()
    // One being sent is closed when that attempt is over (round), so what became of it is known.
    if (this.carrying !== row.id) await this.drop(row.id)
  }
  private async drop(id: string): Promise<void> {
    try {
      const row = this.rows.find(item => item.id === id), posted = this.posted.find(item => item.id === id)
      if (row) { await this.move(row, 'dismissed', () => { if (this.closed) throw new Error(tr('계정이 변경되었습니다.')) }); recordConnectionStep('comment-closed', `from ${row.state}`) }
      this.posted = this.posted.filter(item => item.id !== id)
      if (posted || row?.state === 'submitted') this.removed(posted ?? row!)
    } finally { this.dropped.delete(id); this.publish() }
  }
  private put(id: string, row: PendingCommentCreation | null): void { this.rows = row ? this.rows.map(item => item.id === id ? row : item) : this.rows.filter(item => item.id !== id) }
  private async move(row: PendingCommentCreation, state: CommentCreationState | 'dismissed', validate: () => void): Promise<PendingCommentCreation | null> {
    const moved = await this.store<PendingCommentCreation | null>({ kind: 'comment-creation-state', id: row.id, expected: row.state, state }, validate)
    this.put(row.id, moved); this.publish(); return moved
  }
  // A person's press: whatever waited for another try goes with it.
  private now(): void { this.attempt = 0; this.unschedule(); this.kick() }
  private next(held: ReadonlySet<string>): PendingCommentCreation | undefined { return this.rows.find(row => waits(row) && !this.dropped.has(row.id) && !held.has(place(row))) }
  private kick(): void {
    if (this.closed || this.job || this.wake || this.status !== 'ready' || !this.next(new Set())) return
    try { this.validate(true) } catch { return } // resume() brings it back with the connection.
    const abort = new AbortController(); this.abort = abort
    const task = this.round(abort.signal).catch(() => { this.status = 'error'; if (!abort.signal.aborted) this.later() }).finally(() => {
      this.job = null; this.carrying = null; if (this.abort === abort) this.abort = null
      this.publish()
      if (this.status === 'ready') this.kick()
      else if (!this.wake) { try { this.validate(true); void this.refresh().catch(() => {}) } catch { /* resume() reads it again. */ } }
    })
    this.job = task
  }
  private later(): void {
    this.attempt += 1
    recordRetry('comment', this.failed.stage, this.failed.error, postRetryDelay(this.attempt))
    this.unschedule()
    this.wake = setTimeout(() => { this.wake = null; if (this.status === 'ready') this.kick(); else void (async () => this.refresh())().catch(() => {}) }, postRetryDelay(this.attempt))
  }
  private async round(signal: AbortSignal): Promise<void> {
    const held = new Set<string>()
    for (let row = this.next(held); row && !signal.aborted; row = this.next(held)) {
      this.carrying = row.id
      const over = await this.carry(row, signal, () => { signal.throwIfAborted(); this.validate() })
      this.carrying = null
      if (this.dropped.has(row.id)) await this.drop(row.id)
      else if (over) this.attempt = 0
      else held.add(place(row))
    }
    if (held.size && !signal.aborted) this.later()
  }
  // Whether the comment is over: on the server, refused, or deleted since. If not, it waits for another try.
  private async carry(row: PendingCommentCreation, signal: AbortSignal, validate: () => void): Promise<boolean> {
    if (row.state === 'submitted') {
      const seen = await this.look(row, signal)
      if (seen === 'retry') return false
      if (seen !== 'absent') { await this.settle(row, seen, 'look', validate); return true }
      // The server's own copy has no such comment: the attempt being checked wrote nothing, so it goes again.
      row = (await this.move(row, 'prepared', validate))!
    }
    if (this.dropped.has(row.id)) return false
    const outcome = await this.send(row, signal, validate)
    if (outcome === 'retry') return false
    await this.settle(this.rows.find(item => item.id === row.id)!, outcome, 'send', validate)
    return true
  }
  // How it ended is written to connection-check.log: a record that closes with no line before it was closed by a person.
  // retired: posted once and deleted since — over, with nothing to report as an error.
  private async settle(row: PendingCommentCreation, ended: Ended, after: 'look' | 'send', validate: () => void): Promise<void> {
    const kept = await this.store<PendingCommentCreation | null>({ kind: 'comment-creation-state', id: row.id, expected: row.state, state: ended === 'retired' ? 'dismissed' : ended }, validate)
    recordConnectionStep('comment-ended', `${ended} after ${after}`)
    if (ended === 'confirmed') {
      this.posted = [...this.posted, { ...row, state: 'confirmed' }]
      const timer = setTimeout(() => { this.timers.delete(timer); this.posted = this.posted.filter(item => item.id !== row.id); this.publish() }, postedCommentMs)
      this.timers.add(timer)
    }
    this.put(row.id, kept); this.publish()
    if (ended === 'confirmed') this.written(row)
  }
  private async look(pending: PendingCommentCreation, signal: AbortSignal): Promise<'confirmed' | 'rejected' | 'absent' | 'retired' | 'retry'> {
    const reader = this.open()
    try {
      this.validate(true)
      const gate = (): void => { signal.throwIfAborted(); this.validate(true) }
      const doc = await reader.getDocument(`${documents}/channels/${pending.channelId}/posts/${pending.postId}/comments/${pending.id}`, signal, gate)
      if (doc) return stringField(doc.fields, 'authorId', 160) === this.uid ? 'confirmed' : 'rejected'
      // Not there: deleted since (by anyone), or never written. Only the server's deletion record tells them apart.
      return await this.deleted(reader, pending, signal, gate) ? 'retired' : 'absent'
    } catch (error) { this.failed = { stage: 'look', error }; return error instanceof ReadFailure && error.code === 'permission' ? 'rejected' : 'retry' }
    finally { reader.close() }
  }
  // A1 §3-4: the comment's deletion record, or its post's, read from the server (never a cache). A read that fails
  // throws: the comment is then neither sent again nor ended, and is looked at again later.
  private async deleted(reader: Pick<FirestoreReader, 'getDocument'>, pending: PendingCommentCreation, signal: AbortSignal, gate: () => void): Promise<boolean> {
    const root = `${documents}/channels/${pending.channelId}`
    if (await reader.getDocument(`${root}/deletedComments/${pending.id}`, signal, gate)) return true
    return Boolean(await reader.getDocument(`${root}/deletedPosts/${pending.postId}`, signal, gate))
  }
  // The post and the answered comment as they are now: the open post's own copy, or read from the server for a comment
  // that goes on while its post is not on screen.
  private async current(pending: PendingCommentCreation, signal: AbortSignal): Promise<{ post: FirestoreDocument; voice: ChannelVoice | null; parentAuthorName?: string }> {
    let post: FirestoreDocument | null = null, parentAuthorName: string | undefined
    try { post = this.post(pending); if (pending.parent) parentAuthorName = this.parent(pending, pending.parent) } catch { post = null; parentAuthorName = undefined }
    const held = this.channel(pending)
    if (post && held && (!pending.parent || parentAuthorName)) return { post, voice: channelVoiceOf(held), ...(parentAuthorName ? { parentAuthorName } : {}) }
    const reader = this.open(), root = `${documents}/channels/${pending.channelId}/posts/${pending.postId}`, gate = (): void => { signal.throwIfAborted(); this.validate(true) }
    try {
      // Who owns the channel decides whose name is written, so it is known before the comment goes.
      const voice = channelVoiceOf(held ?? await reader.getDocument(`${documents}/channels/${pending.channelId}`, signal, gate))
      if (post && (!pending.parent || parentAuthorName)) return { post, voice, ...(parentAuthorName ? { parentAuthorName } : {}) }
      const read = await reader.getDocument(root, signal, gate)
      if (!read) throw new ChannelCommentCreationFailure('refused')
      if (!pending.parent) return { post: read, voice }
      const answered = await reader.getDocument(`${root}/comments/${pending.parent.id}`, signal, gate)
      const name = !answered ? '' : voice && stringField(answered.fields, 'authorId', 160) === voice.ownerId ? voice.name : stringField(answered.fields, 'authorName', 512).trim()
      if (!name) throw new ChannelCommentCreationFailure('refused')
      return { post: read, voice, parentAuthorName: name }
    } catch (error) {
      if (error instanceof ReadFailure && error.code === 'permission') throw new ChannelCommentCreationFailure('refused')
      throw error
    } finally { reader.close() }
  }
  private async send(row: PendingCommentCreation, signal: AbortSignal, validate: () => void): Promise<Attempt> {
    let post: FirestoreDocument
    try {
      this.validate(true)
      const source = await this.current(row, signal); validate()
      post = source.post
      const fresh = commentCreationRequest({ ...request(row), ...this.signed(source.voice), postRevision: channelPostRevision(post),
        ...(row.parent ? { parentAuthorName: source.parentAuthorName } : {}) })
      if (JSON.stringify(fresh) !== JSON.stringify(request(row))) { const moved = await this.store<PendingCommentCreation>({ kind: 'comment-creation-rebase', id: row.id, expected: 'prepared', request: fresh }, validate); this.put(row.id, moved); row = moved }
    } catch (error) { this.failed = { stage: 'source', error }; return error instanceof ChannelCommentCreationFailure && error.delivery === 'refused' ? this.refused(row, signal) : 'retry' }
    row = (await this.move(row, 'submitted', validate))!
    const reader = this.open()
    try {
      await reader.createChannelComment(this.uid, request(row), signal, () => { validate(); this.validate(true); return post })
      return 'confirmed'
    } catch (error) {
      this.failed = { stage: 'commit', error }
      const delivery = error instanceof ChannelCommentCreationFailure ? error.delivery : 'unknown'
      if (delivery === 'refused') return this.refused(row, signal)
      // It never left: it waits as prepared, not as a result someone has to look for.
      if (delivery !== 'unknown') await this.move(row, 'prepared', () => { if (this.closed) throw new Error(tr('계정이 변경되었습니다.')) })
      return 'retry'
    } finally { reader.close() }
  }
  // A refusal of a comment deleted elsewhere (its id or its post): over, not failed — a post that is gone has no list to let it go from. The
  // record unread: looked at later — unless this account may not read there any more, which is a refusal too.
  private async refused(row: PendingCommentCreation, signal: AbortSignal): Promise<Attempt> {
    let reader: ReturnType<typeof this.open> | null = null
    try { reader = this.open(); return await this.deleted(reader, row, signal, () => { signal.throwIfAborted(); this.validate(true) }) ? 'retired' : 'rejected' }
    catch (error) { return error instanceof ReadFailure && error.code === 'permission' ? 'rejected' : 'retry' }
    finally { reader?.close() }
  }
  async close(): Promise<void> { this.closed = true; this.pause(); for (const timer of this.timers) clearTimeout(timer); await this.job?.catch(() => {}); this.rows = []; this.posted = [] }
}
