import { createHash, randomUUID } from 'node:crypto'
import { observePostCreation } from './channel-post-observation'
import { callMorseFunction, MorseCallableFailure } from '../network/morse-callable'
import { uploadChannelPostPhoto } from '../network/channel-post-photo-upload-api'
import { UploadRefused } from '../network/upload-refused'
import { deleteStorageObject } from '../network/storage-object'
import { documents, ReadFailure, stringField, type FirestoreDocument } from '../network/firestore-values'
import type { PostCreationObservation } from '../../shared/channel-post-creation'
import { postCreationRequest, type PostCreationPrepare, type PostCreationRequest, type PostCreationSnapshot, type PendingPostCreation, type PostCreationAction } from '../../shared/channel-post-creation'
import type { PostCreationCommand, PostPhotoRecord } from '../storage/channel-post-creation-table'
import { FirestoreReader, type ReadCredentials } from '../network/firestore-rpc'
import { ChannelPostCreationFailure, postCreationContext, validatePostCreationSource, type PostCreationSource } from '../network/channel-post-creation-write'
import { tr } from '../../shared/i18n'
import { foreignError } from '../platform/foreign-error'
import { backgroundImageInfo } from '../../shared/background-photo-bytes'
import { channelPostUploadPath, maxPostVideoSeconds, postUploads, type PostMediaInput, type PostMediaPart } from '../../shared/channel-post-photo'
import { postVideoCodecsOk, postVideoSeconds, postVideoSize } from '../media/post-video-size'
import { recordConnectionStep, recordRetry } from '../platform/connection-diagnostics'
import { photoSizePath } from '../../shared/photo-sizes'

// What one attempt came to: the post is on the server, it will not be, it goes again after a wait, or it must be
// looked for first because the attempt may have reached the server.
type Attempt = 'confirmed' | 'rejected' | 'retry' | 'check' | 'retired'
// A post on its way goes again by itself, as a message does in Telegram (random_id) and a post does on Android
// (e8b6b3e, F-ST-001): what never left goes when the connection is back, and one whose outcome is unknown is looked
// for on the server and sent again under the same id if it is not there — the write only creates the post while that
// id is free (currentDocument exists:false), so it cannot publish twice. The wait grows to a minute while the
// connection is up (user decision 2026-09-29) and starts again when it comes back.
export function postRetryDelay(attempt: number): number { return Math.min(60000, 1000 * 2 ** Math.max(0, attempt - 1)) }
const request = (pending: PendingPostCreation): PostCreationRequest => { const { state: _state, ...value } = pending; return value }

export class ChannelPostCreation {
  private closed = false
  private job: Promise<void> | null = null
  private abort: AbortController | null = null
  private observation: { scope: string; value: PostCreationObservation } | null = null
  private observationTimer: ReturnType<typeof setTimeout> | null = null
  private attempt = 0
  // The step that failed last and why, for connection-check.log.
  private failed: { stage: string; error: unknown } = { stage: '', error: null }
  private wake: ReturnType<typeof setTimeout> | null = null
  private value: PostCreationSnapshot = { observation: null, canCheck: false, status: 'loading', busy: false, canSend: false, pending: null, message: '', progress: null, waiting: false }
  constructor(private readonly uid: string, private readonly auth: ReadCredentials, private readonly allowed: (network: boolean) => void,
    private readonly channel: (channelId: string) => PostCreationSource,
    private readonly readScope: (channelId: string, doc?: FirestoreDocument | null) => string,
    private readonly store: <T>(command: PostCreationCommand, validate: () => void) => Promise<T>, private readonly changed: () => void,
    // The reads and the write, over Firestore; a test gives its own.
    private readonly open: () => Pick<FirestoreReader, 'getDocument' | 'createChannelPost' | 'close'> = () => new FirestoreReader(auth)) {}
  private validate(network = false): void { if (this.closed) throw new Error(tr('계정이 변경되었습니다.')); this.auth.signal.throwIfAborted(); this.allowed(network) }
  private source(request: PostCreationRequest, network = true): PostCreationSource {
    this.validate(network)
    const source = this.channel(request.channelId); validatePostCreationSource(this.uid, request, source); return source
  }
  get snapshot(): PostCreationSnapshot {
    let canSend = false
    if (this.value.status === 'ready' && !this.value.busy && this.value.pending?.state === 'prepared') { try { this.source(this.value.pending); canSend = true } catch { /* Draft recovery does not require current remote access. */ } }
    let scope: string | null = null
    if (this.value.status === 'ready' && this.value.pending && ['submitted', 'confirmed'].includes(this.value.pending.state)) {
      try { this.validate(true); scope = this.readScope(this.value.pending.channelId) } catch { /* Current read authority is independent of old posting authority. */ }
    }
    const observation = scope && this.observation?.scope === scope && Date.now() - this.observation.value.observedAt < 30000 ? { ...this.observation.value } : null
    return { ...this.value, observation, canCheck: Boolean(scope) && !this.value.busy, canSend, pending: this.value.pending ? { ...this.value.pending } : null }
  }
  private clearObservation(): void { this.observation = null; if (this.observationTimer) clearTimeout(this.observationTimer); this.observationTimer = null }
  private unschedule(): void { if (this.wake) clearTimeout(this.wake); this.wake = null }
  // The connection went: what is in flight stops, and the post waits as it is for resume().
  pause(): void { this.abort?.abort(); this.clearObservation(); this.unschedule() }
  // The connection is back: a post still on its way goes at once.
  // A record not read yet (the account connected under the lock) or whose store failed is read first; refresh() goes on from it.
  resume(): void { this.attempt = 0; this.unschedule(); if (this.value.status === 'ready' || this.job) this.kick(); else void (async () => this.refresh())().catch(() => {}) }
  private publish(): void { if (!this.closed) this.changed() }
  private run(operation: (signal: AbortSignal) => Promise<void>): Promise<void> {
    this.validate()
    if (this.job) throw new Error(tr('진행 중인 글 게시 기록을 확인해 주세요.'))
    this.clearObservation(); this.unschedule()
    const abort = new AbortController(); this.abort = abort; this.value.busy = true; this.value.message = ''
    const task = Promise.resolve().then(() => operation(abort.signal)).catch(error => {
      // Review 11-21 21:4x #6: a pause's abort (or a dropped line) is said in these words, not the abort's English.
      this.value.status = 'error'; this.value.message = tr('앞에서 한 일을 아직 확인하고 있어요. 잠시 후 다시 시도해 주세요.')
      throw foreignError(error) ? new Error(this.value.message) : error
    }).finally(() => { if (this.job === task) this.job = null; if (this.abort === abort) this.abort = null; this.value.busy = false; this.value.progress = null; this.publish() })
    this.job = task; this.publish(); return task
  }
  refresh(): Promise<void> {
    return this.run(async signal => {
      const validate = (): void => { signal.throwIfAborted(); this.validate() }
      const pending = await this.store<PendingPostCreation | null>({ kind: 'post-creation-read' }, validate)
      validate(); this.value.pending = pending; this.value.status = 'ready'; this.value.waiting = pending?.state === 'prepared' || pending?.state === 'submitted'
    }).then(() => { this.kick() })
  }
  // blurs: B561 — each photo's 24px blurred JPEG in base64 (made where Electron draws, index.ts), '' when none.
  // #545: an entry may be a video — its size read from its own MP4 track, its length as the window measured it, its
  // picture a second upload.
  // #1085: only the device and what the open channel says of its author's right are asked; with no line it is kept here and goes later (carry),
  // where the right is read from the server again.
  prepare(input: PostCreationPrepare, media: PostMediaPart[] = [], blurs: string[] = []): Promise<void> {
    if (this.value.status !== 'ready' || this.value.pending) throw new Error(tr('이전 글 게시 기록을 먼저 확인해 주세요.'))
    this.validate()
    const hashes = (bytes: Uint8Array) => ({ sha256: createHash('sha256').update(bytes).digest('hex'), md5: createHash('md5').update(bytes).digest('base64'), size: bytes.byteLength })
    const photoInfo = media.map((part, index) => {
      const blur = blurs[index] ?? ''
      if (part.kind === 'video') {
        // Review 12-22 23:5x ①: the length measured from the MP4, not only the window's figure.
        const size = postVideoSize(part.bytes), seconds = postVideoSeconds(part.bytes), poster = backgroundImageInfo(part.poster, true)
        if (!postVideoCodecsOk(part.bytes) || seconds > maxPostVideoSeconds + .5 || Math.abs(seconds - part.duration) > 1) throw new Error(tr('게시할 영상을 다시 준비해 주세요.'))
        return { kind: 'video' as const, id: randomUUID(), ...hashes(part.bytes), width: size.width, height: size.height, duration: part.duration,
          ...(blur ? { blur } : {}), poster: { id: randomUUID(), ...hashes(part.poster), width: poster.width, height: poster.height } }
      }
      const info = backgroundImageInfo(part.bytes, true)
      return { id: randomUUID(), ...hashes(part.bytes), width: info.width, height: info.height, ...(blur ? { blur } : {}) }
    })
    const photos = media.flatMap(part => part.kind === 'video' ? [part.bytes, part.poster] : [part.bytes])
    const request = postCreationRequest({ ...input, photos: photoInfo, ...postCreationContext(this.uid, input.channelId, this.channel(input.channelId)) })
    return this.run(async signal => {
      const validate = (): void => { signal.throwIfAborted(); this.source(request, false) }
      this.value.waiting = false
      this.value.pending = await this.store<PendingPostCreation>({ kind: 'post-creation-prepare', request, photos }, validate)
      this.unasked = request.id
      this.value.status = 'ready'
    })
  }
  action(action: PostCreationAction): Promise<void> {
    const pending = this.value.pending
    if (action.action === 'dismiss' && this.job && pending?.id === action.id && pending.state === 'prepared' && action.state === 'prepared') return this.cancel(pending.id)
    // Pressed as its upload ended: the post is being written by now.
    if (action.action === 'dismiss' && action.state === 'prepared' && pending?.id === action.id && pending.state === 'submitted') throw new Error(tr('이전 글의 게시 결과를 확인하고 있습니다. 잠시 후 다시 시도해 주세요.'))
    if (this.value.status !== 'ready' || !pending || pending.id !== action.id || pending.state !== action.state || (action.action === 'send' && pending.state !== 'prepared') || (action.action === 'check' && !['submitted', 'confirmed'].includes(pending.state))) throw new Error(tr('최신 글 게시 기록을 확인해 주세요.'))
    return this.run(async signal => {
      const validate = (): void => { signal.throwIfAborted(); this.validate() }
      if (action.action === 'check') {
        this.validate(true)
        const scope = this.readScope(pending.channelId), reader = new FirestoreReader(this.auth)
        const access = (doc?: FirestoreDocument | null): void => { validate(); this.validate(true); if (this.readScope(pending.channelId, doc) !== scope) throw new Error(tr('게시물 조회 범위가 변경되었습니다.')) }
        try {
          const doc = await reader.getDocument(`${documents}/channels/${pending.channelId}/posts/${pending.id}`, signal, access)
          access(doc); this.observation = { scope, value: observePostCreation(pending, doc) }
        } catch {
          try { access(); this.observation = { scope, value: { outcome: 'unavailable', observedAt: Date.now() } } } catch { /* The account, the place or the record changed meanwhile: nothing is told. */ }
        } finally { reader.close() }
        if (this.observation) this.observationTimer = setTimeout(() => { this.clearObservation(); this.publish() }, 30000)
        return
      }
      if (action.action === 'dismiss') {
        this.value.pending = await this.store<null>({ kind: 'post-creation-state', id: pending.id, expected: pending.state, state: 'dismissed' }, validate)
        this.value.waiting = false
        if (pending.state === 'prepared' && this.unasked === pending.id) void this.sweep(pending)
        recordConnectionStep('post-closed', `from ${pending.state}`)
        return
      }
      this.attempt = 0
      await this.carry(signal, validate)
    }).then(() => { this.kick() })
  }
  // #658: «전송 취소» while its photos and videos go up (minutes, for a video): the upload stops first, then the record is closed. One
  // whose post was already being written is not closed here: it is looked for as ever.
  private cancelling = false
  // #1085: what was to be shown with it, for a post taken back once its box is closed: the window gives it to the box again.
  async media(id: string): Promise<PostMediaInput[]> {
    this.validate()
    const pending = this.value.pending
    if (this.value.status !== 'ready' || pending?.id !== id) throw new Error(tr('최신 글 게시 기록을 확인해 주세요.'))
    if (!pending.photos.length) return []
    const kept = (await this.store<PostPhotoRecord[]>({ kind: 'post-photo-read', id }, () => this.validate())).map(photo => photo.bytes)
    return pending.photos.map(photo => photo.kind === 'video' ? { video: kept.shift()!, poster: kept.shift()!, duration: photo.duration! } : kept.shift()!)
  }
  private async cancel(id: string): Promise<void> {
    this.cancelling = true
    try {
      this.abort?.abort(); await this.job?.catch(() => {})
      if (this.value.status !== 'ready') await this.refresh()
      const pending = this.value.pending
      if (pending?.id !== id || pending.state !== 'prepared') throw new Error(tr('이전 글의 게시 결과를 확인하고 있습니다. 잠시 후 다시 시도해 주세요.'))
      await this.action({ id, state: 'prepared', action: 'dismiss' })
    } finally { this.cancelling = false; this.kick() }
  }
  // Review 12-24 (#658): the server clears a post's files when the post goes (morse-media-cleanup.js cleanupDeletedChannelPostMedia);
  // one that never came to be has none, so what this device put up for it is taken back here, as storage.rules lets its owner
  // (channel_posts · channel_videos · channel_video_thumbs). Asked once: with no line, they stay.
  // Only a post made in this run of the app and never asked for: `unasked` goes before the first ask, and nothing brings it back. A post read
  // from the device may have been asked for in an earlier run, whose write can still land; its files stay.
  private unasked = ''
  private async sweep(pending: PendingPostCreation): Promise<void> {
    const paths = postUploads(pending.photos).map(upload => channelPostUploadPath(pending.channelId, upload))
    let gone = 0
    for (const path of paths) {
      try { await deleteStorageObject(this.auth, path, AbortSignal.any([this.auth.signal, AbortSignal.timeout(30000)])); gone++ } catch { /* not put up yet, or no line */ }
    }
    // The smaller copies the server made of its photos (morse-photo-sizes.js); one still being made goes by itself, its photo gone.
    for (const path of paths.flatMap(each => (['m', 'x'] as const).flatMap(size => photoSizePath(each, size) ?? [])))
      await deleteStorageObject(this.auth, path, AbortSignal.any([this.auth.signal, AbortSignal.timeout(30000)])).catch(() => {})
    if (paths.length) recordConnectionStep('post-files', `taken back ${gone} of ${paths.length}`)
  }
  // The post on its way, taken one step further by itself: sent when prepared, looked for when its outcome is unknown.
  private kick(): void {
    const pending = this.value.pending
    if (this.closed || this.cancelling || this.job || this.wake || this.value.status !== 'ready' || !pending || !['prepared', 'submitted'].includes(pending.state)) return
    try { this.validate(true) } catch { return } // resume() brings it back with the connection.
    void this.run(async signal => { await this.carry(signal, () => { signal.throwIfAborted(); this.validate() }) }).then(() => { this.kick() }, () => {})
  }
  private later(): void {
    this.attempt += 1
    recordRetry('post', this.failed.stage, this.failed.error, postRetryDelay(this.attempt))
    this.unschedule()
    this.wake = setTimeout(() => { this.wake = null; this.kick() }, postRetryDelay(this.attempt))
  }
  private async carry(signal: AbortSignal, validate: () => void): Promise<void> {
    let pending = this.value.pending
    if (!pending) return
    if (pending.state === 'submitted') {
      const seen = await this.look(pending, signal)
      if (seen === 'retry') { this.value.waiting = true; if (!signal.aborted) this.later(); return }
      if (seen === 'retired') { await this.settle(pending, 'retired', 'look', validate); return }
      if (seen !== 'absent') { await this.settle(pending, seen, 'look', validate); return }
      // The server's own copy has no such post: the attempt being checked wrote nothing, so it goes again.
      pending = this.value.pending = await this.store<PendingPostCreation>({ kind: 'post-creation-state', id: pending.id, expected: 'submitted', state: 'prepared' }, validate)
    }
    const outcome = await this.send(pending, signal, validate)
    if (outcome === 'confirmed' || outcome === 'rejected') { await this.settle(this.value.pending!, outcome, 'send', validate); return }
    // Posted once and deleted since (A1): the job is over, with nothing to report as an error, and its words stay gone.
    if (outcome === 'retired') { await this.settle(this.value.pending!, 'retired', 'send', validate); return }
    this.value.waiting = true
    if (!signal.aborted) this.later()
    this.value.message = tr('글을 보내지 못했습니다. 연결되면 이어서 게시합니다.')
  }
  // How it ended is written to connection-check.log: a record that closes with no line before it was closed by a person.
  private async settle(pending: PendingPostCreation, ended: 'confirmed' | 'rejected' | 'retired', after: 'look' | 'send', validate: () => void): Promise<void> {
    const outcome = ended === 'rejected' ? 'rejected' : 'confirmed'
    this.value.pending = await this.store<PendingPostCreation>({ kind: 'post-creation-state', id: pending.id, expected: pending.state, state: outcome }, validate)
    recordConnectionStep('post-ended', `${ended} after ${after}`)
    this.attempt = 0; this.value.waiting = false
    this.value.message = ended === 'retired' ? tr('이미 삭제된 글이라 다시 올리지 않았습니다.') : ''
  }
  // Whether the server has the post whose attempt went unanswered.
  private async look(pending: PendingPostCreation, signal: AbortSignal): Promise<'confirmed' | 'rejected' | 'absent' | 'retired' | 'retry'> {
    const reader = this.open()
    try {
      this.validate(true)
      const gate = (): void => { signal.throwIfAborted(); this.validate(true) }
      const doc = await reader.getDocument(`${documents}/channels/${pending.channelId}/posts/${pending.id}`, signal, gate)
      // Not there: deleted since, or never written — the server's deletion record tells them apart (A1 §3-4).
      if (!doc) return await this.deleted(reader, pending, signal, gate) ? 'retired' : 'absent'
      // The id is this device's own; a post under it by this account is the one sent, even if edited since.
      // #564: one in a channel that does not name its owner names the channel, whoever wrote it.
      return [this.uid, pending.channelId].includes(stringField(doc.fields, 'authorId', 160)) && stringField(doc.fields, 'channelId', 160) === pending.channelId ? 'confirmed' : 'rejected'
    } catch (error) { this.failed = { stage: 'look', error }; return error instanceof ReadFailure && error.code === 'permission' ? 'rejected' : 'retry' }
    finally { reader.close() }
  }
  // A1 §3-4: the post's deletion record, read from the server (never a cache). A read that fails throws: the post is
  // then neither sent again nor ended, and is looked at again later.
  private async deleted(reader: Pick<FirestoreReader, 'getDocument'>, pending: PendingPostCreation, signal: AbortSignal, gate: () => void): Promise<boolean> {
    return Boolean(await reader.getDocument(`${documents}/channels/${pending.channelId}/deletedPosts/${pending.id}`, signal, gate))
  }
  // The channel as it is now: the open channel's own copy, or read from the server for a post that goes on while the
  // channel is not on screen (after a restart, or from another channel).
  private async currentSource(channelId: string, signal: AbortSignal): Promise<PostCreationSource> {
    try { return this.channel(channelId) } catch { /* not the channel on screen */ }
    const reader = this.open(), root = `${documents}/channels/${channelId}`, gate = (): void => { signal.throwIfAborted(); this.validate(true) }
    try {
      const channel = await reader.getDocument(root, signal, gate)
      if (!channel) throw new ChannelPostCreationFailure('refused')
      const admin = stringField(channel.fields, 'ownerId', 160) === this.uid ? undefined : await reader.getDocument(`${root}/admins/${this.uid}`, signal, gate) ?? undefined
      return { channel, admin }
    } catch (error) {
      if (error instanceof ReadFailure && error.code === 'permission') throw new ChannelPostCreationFailure('refused')
      throw error
    } finally { reader.close() }
  }
  private async send(pending: PendingPostCreation, signal: AbortSignal, validate: () => void): Promise<Attempt> {
    let source: PostCreationSource
    try {
      this.validate(true)
      source = await this.currentSource(pending.channelId, signal); validate()
      // Only the channel conditions it is checked against may have moved; what the post says is its own.
      const current = postCreationRequest({ ...request(pending), ...postCreationContext(this.uid, pending.channelId, source) })
      if (JSON.stringify(current) !== JSON.stringify(request(pending))) pending = this.value.pending = await this.store<PendingPostCreation>({ kind: 'post-creation-rebase', id: pending.id, expected: 'prepared', request: current }, validate)
    } catch (error) { this.failed = { stage: 'source', error }; return error instanceof ChannelPostCreationFailure && error.delivery === 'refused' ? 'rejected' : 'retry' }
    if (pending.photos.length) {
      try { await this.uploadPhotos(pending, signal, validate) }
      catch (error) { this.failed = { stage: 'upload', error }; return error instanceof UploadRefused || (error instanceof MorseCallableFailure && error.delivery === 'answered') ? 'rejected' : 'retry' }
    }
    this.unasked = ''
    this.value.pending = await this.store<PendingPostCreation>({ kind: 'post-creation-state', id: pending.id, expected: 'prepared', state: 'submitted' }, validate); this.publish()
    const reader = this.open()
    try {
      await reader.createChannelPost(this.uid, request(pending), signal, () => { validate(); this.validate(true); return source })
      return 'confirmed'
    } catch (error) {
      this.failed = { stage: 'commit', error }
      const delivery = error instanceof ChannelPostCreationFailure ? error.delivery : 'unknown'
      // A refusal of a post deleted elsewhere: over, not failed. The record unread: looked at later.
      if (delivery === 'refused') {
        try { return await this.deleted(reader, pending, signal, () => { signal.throwIfAborted(); this.validate(true) }) ? 'retired' : 'rejected' }
        catch { return 'check' }
      }
      if (delivery === 'unknown') return 'check'
      // It never left: it waits as prepared, not as a result someone has to look for.
      this.value.pending = await this.store<PendingPostCreation>({ kind: 'post-creation-state', id: pending.id, expected: 'submitted', state: 'prepared' }, () => { if (this.closed) throw new Error(tr('계정이 변경되었습니다.')) })
      return 'retry'
    } finally { reader.close() }
  }
  // ChannelService.createPost: the upload grant, then every photo. The post is written only after all are stored.
  private async uploadPhotos(pending: PendingPostCreation, signal: AbortSignal, validate: () => void): Promise<void> {
    this.validate(true)
    // #664: the server's leave to upload lasts 15 minutes (morse-media-authorization.js, storage.rules canUploadPost) and is one for the whole
    // post: ten videos on a home line outlast it, and the refusal closed the post. Asked for again on the way, before it ends.
    // #564: the answer says whose files they are to be — the channel's, in one that does not name its owner.
    let asked = 0, owner = this.uid
    const allowed = async (): Promise<void> => {
      if (Math.abs(Date.now() - asked) < 10 * 60_000) return
      const answer = await callMorseFunction(this.auth, 'prepareMorseChannelMediaUpload', { channelId: pending.channelId, postId: pending.id }, signal)
      owner = typeof answer.ownerUid === 'string' && answer.ownerUid ? answer.ownerUid : this.uid
      asked = Date.now()
    }
    await allowed()
    // #545: a video is two uploads, its MP4 and its picture, in the post's order.
    const photos = await this.store<PostPhotoRecord[]>({ kind: 'post-photo-read', id: pending.id }, validate)
    const uploads = postUploads(pending.photos), total = photos.reduce((sum, photo) => sum + photo.bytes.byteLength, 0)
    let before = photos.reduce((sum, photo) => sum + (photo.uploaded ? photo.bytes.byteLength : 0), 0), shown = -1
    const moved = (bytes: number): void => {
      const loaded = before + bytes, percent = Math.floor(loaded * 100 / total)
      if (percent !== shown) { shown = percent; this.value.progress = { loaded, total }; this.publish() }
    }
    for (const [index, photo] of photos.entries()) {
      const upload = uploads[index]
      if (!upload || upload.id !== photo.id || upload.kind !== photo.kind) throw new UploadRefused(tr('게시할 사진 기록을 확인하지 못했습니다.'))
      if (photo.uploaded) continue
      this.value.message = tr('사진 올리는 중 ({0}/{1})', [index + 1, photos.length]); this.publish(); moved(0)
      await uploadChannelPostPhoto(this.auth, owner, { channelId: pending.channelId, postId: pending.id, sha256: upload.sha256, md5: upload.md5 }, photo, signal,
        async session => { await this.store({ kind: 'post-photo-state', id: pending.id, photoId: photo.id, session }, validate) }, () => { validate(); this.validate(true) }, moved, allowed)
      await this.store({ kind: 'post-photo-state', id: pending.id, photoId: photo.id, uploaded: true }, validate)
      before += photo.bytes.byteLength
    }
    this.value.progress = null; this.publish()
  }
  async close(): Promise<void> { this.closed = true; this.pause(); await this.job?.catch(() => {}); this.value.pending = null }
}
