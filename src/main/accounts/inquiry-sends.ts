import { createHash } from 'node:crypto'
import type { InquiryMessageKind, InquirySendItem } from '../../shared/channel-inquiries'
import type { ReadCredentials } from '../network/firestore-rpc'
import { seoulBucket, storageBucket, type UploadBucket } from '../media/storage-place'
import { callableWaitMs, callMorseFunction, MorseCallableFailure, transientAnswers } from '../network/morse-callable'
import { uploadInquiryAttachment } from '../network/inquiry-photo-upload-api'
import { UploadRefused } from '../network/upload-refused'
import { DeliveryCommandFailure } from '../storage/delivery-client'
import type { InquirySendCommand, InquirySendMedia, StoredInquirySend } from '../storage/inquiry-send-table'
import { mediaOfFields, type SendingMedia } from '../messaging/sending-media'
import { tr } from '../../shared/i18n'
import { deliveryReason, stickerReferenceRefusals, suspendedNotice, suspendedRejection } from '../messaging/text-identity'
import type { SendSuspension } from '../messaging/send-suspension'
import { stickerSidePx } from '../../shared/stickers'
import { recordRetry } from '../platform/connection-diagnostics'

// The device's queue of messages sent into inquiry rooms (user decision 2026-09-29: it survives a restart, as
// Telegram's outgoing messages do and Android's and iOS's inquiry queues do). A message is handed over once and then
// goes by itself: its file up to Storage (the object is named by the message id, so an upload that broke is resumed,
// not doubled), then sendMorseInquiryMessage under its client message id, which the server accepts once and answers
// again with the same acknowledgement (morse-release-authority.js acceptedMessages). So whatever became of an attempt
// — never left, or no answer — it goes again under the same id, after a wait that grows to a minute while the
// connection is up and at once when the connection comes back. Only the server's refusal stops it; the person can
// then send it again or take it away. A room's messages go in the order they were written; a file still going up is not
// being sent yet (#465, «texts first» as the chats have it, outbox.ts holdsBack): the texts after it go past it, the files
// after it wait for it, and other rooms neither wait for it nor are stopped by it.
export function inquiryRetryDelay(attempt: number): number { return Math.min(60000, 1000 * 2 ** Math.max(0, attempt - 1)) }
// How long a message that went is still drawn from here, until the room's own history shows it.
const sentVisibleMs = 60000
// Rooms whose file goes up at the same time; a file is held in memory while it does (50 MB at most).
const maxUploads = 4
const goingUp = (row: StoredInquirySend): boolean => Boolean(row.media) && !row.mediaUrl

export interface InquirySendRequest { id: string; inquiryId: string; message: Record<string, unknown>; preview: { kind: InquiryMessageKind; text: string }
  media?: { bytes: Uint8Array; extension: InquirySendMedia['extension']; noun: string; urlInText: boolean } }

export class InquirySends {
  private closed = false
  private failed = false
  private loaded = false
  private generation = new AbortController()
  private task: Promise<void> | null = null
  private rerun = false
  // Whether the store still answers (outbox.ts storageUsable), and how many commands failed in a row.
  usable: () => boolean = () => false
  private storeFailures = 0
  private busy: string | null = null
  private readonly uploading = new Map<string, { inquiryId: string; abort: AbortController; task: Promise<void> }>()
  private readonly cancelled = new Set<string>()
  // Where each file's upload is on the server, while the app runs: a cut goes on from there.
  private readonly places = new Map<string, { session: string; bucket?: string }>()
  private rows: StoredInquirySend[] = []
  private retries = new Map<string, { attempt: number; at: number }>()
  private recent = new Map<string, { item: InquirySendItem; until: number }>()
  private wake: ReturnType<typeof setTimeout> | null = null
  // O4: until when the whole queue waits out the account's suspension (0: it does not).
  private holdUntil = 0
  private expiry: ReturnType<typeof setTimeout> | null = null
  constructor(private readonly uid: string, private readonly auth: ReadCredentials, private readonly allowed: () => void,
    private readonly storage: <T>(command: InquirySendCommand) => Promise<T>, private readonly changed: () => void,
    // Sending, over the network; a test gives its own.
    private readonly network: {
      send: (payload: Record<string, unknown>, signal: AbortSignal, validate: () => void) => Promise<unknown>
      upload: (upload: { inquiryId: string; messageId: string; bytes: Uint8Array; extension: InquirySendMedia['extension']; noun: string; sha256: string; md5: string }, signal: AbortSignal, validate: () => void, place: { session: string; bucket?: string }) => Promise<string>
    } = {
      send: (payload, signal, validate) => callMorseFunction(auth, 'sendMorseInquiryMessage', payload, signal, { validate }),
      upload: (upload, signal, validate, place) => uploadInquiryAttachment(auth, uid, upload, AbortSignal.any([signal, AbortSignal.timeout(600000)]), () => {}, validate, place)
    }) {}

  // B269: what each message on its way is drawn from (the account's; see SendingMedia).
  sendingMedia: SendingMedia | null = null
  // Review 11-22 22:5x: the account's send suspension (session.ts), to tell a suspension from the other refusals.
  suspension: SendSuspension | null = null
  // #399: whether a new file goes to the bucket in Seoul (session.ts seoulUploadOn).
  seoulUpload: () => Promise<boolean> = async () => false
  items(): InquirySendItem[] {
    const now = Date.now()
    for (const [id, entry] of this.recent) if (entry.until <= now || this.rows.some(row => row.id === id)) this.recent.delete(id)
    return [...this.rows.map(row => ({ id: row.id, inquiryId: row.inquiryId, kind: row.preview.kind, text: row.preview.text, at: row.createdAt,
      state: row.state === 'failed' ? 'failed' as const : 'sending' as const, reason: row.state !== 'failed' && this.failed ? tr('메시지 대기열을 사용할 수 없습니다. 앱을 다시 열어 주세요.') : row.state !== 'failed' && now < this.holdUntil ? suspendedNotice() : row.reason, busy: row.id === this.busy || this.uploading.has(row.id), ...this.mediaOf(row) })), ...[...this.recent.values()].map(entry => entry.item)]
  }
  // B269: a row's media, and — for a picture read back after a restart — where its bytes are read from when drawn.
  private mediaOf(row: StoredInquirySend): { media?: import('../../shared/delivery').LocalMedia } {
    const media = mediaOfFields(row.message, row.media ? [{ index: 0, name: typeof row.message.fileName === 'string' ? row.message.fileName : '', size: row.media.size }] : [])
    if (!media) return {}
    const stored = row.media
    if (media.kind === 'image' && stored && !row.mediaUrl) this.sendingMedia?.want(row.id, 1, async () => {
      try { const bytes = await this.store<Uint8Array | null>({ kind: 'inquiry-send-media', id: row.id }); return bytes ? { bytes, contentType: inquiryContentType(stored.extension) } : null }
      catch { return null }
    })
    return { media }
  }
  private publish(): void { if (!this.closed) this.changed() }
  private async store<T = void>(command: InquirySendCommand): Promise<T> {
    if (this.closed || this.failed) throw new Error(tr('메시지 대기열을 사용할 수 없습니다. 앱을 다시 열어 주세요.'))
    try { const value = await this.storage<T>(command); this.storeFailures = 0; return value }
    catch (error) {
      if (!(error instanceof DeliveryCommandFailure) || error.code === 'storage') {
        // #587 (as OutboxPump.store): one failed command leaves the queue running, and it looks again a little later; only a
        // store that has given up stops it.
        if (this.usable()) this.lookAgain(inquiryRetryDelay(++this.storeFailures)); else { this.failed = true; this.pause() }
      }
      throw error
    }
  }
  private again: ReturnType<typeof setTimeout> | null = null
  private lookAgain(ms: number): void {
    if (this.closed || this.again) return
    this.again = setTimeout(() => { this.again = null; void this.reload().then(() => { this.loaded = true; this.publish(); this.kick() }).catch(() => {}) }, ms)
    this.again.unref?.()
  }
  private async reload(): Promise<void> {
    this.rows = await this.store<StoredInquirySend[]>({ kind: 'inquiry-send-list' })
    for (const id of this.places.keys()) if (!this.rows.some(row => row.id === id && goingUp(row))) this.places.delete(id)
  }
  async load(): Promise<void> {
    await this.reload()
    this.loaded = true
    this.publish(); this.kick()
  }
  // Handed over: kept on the device first, then sent. The file goes with it, so nothing more is needed from the room.
  async enqueue(request: InquirySendRequest): Promise<void> {
    if (!this.loaded) await this.load()
    const media = request.media ? { extension: request.media.extension, noun: request.media.noun, urlInText: request.media.urlInText, size: request.media.bytes.byteLength,
      sha256: createHash('sha256').update(request.media.bytes).digest('hex'), md5: createHash('md5').update(request.media.bytes).digest('base64') } : null
    // B269: the picture it is drawn from, kept before it is queued (the row may be drawn before the write answers), let go
    // if it is not.
    if (request.message.type === 'image' && request.media) this.sendingMedia?.keepPictures(request.id, [{ bytes: request.media.bytes, contentType: inquiryContentType(request.media.extension) }])
    try {
      await this.store({ kind: 'inquiry-send-enqueue', id: request.id, inquiryId: request.inquiryId, payload: { message: request.message, preview: request.preview, media },
        ...(request.media ? { bytes: request.media.bytes } : {}), createdAt: Date.now() })
    } catch (error) {
      this.sendingMedia?.forget(request.id)
      if (error instanceof DeliveryCommandFailure && error.code === 'capacity') throw new Error(tr('보내는 중인 메시지가 너무 많습니다. 앞의 메시지가 간 뒤 다시 보내 주세요.'))
      throw error
    }
    await this.reload()
    this.publish(); this.kick()
  }
  // The person sends a refused message again, under the same id.
  async retry(id: string): Promise<void> {
    const row = this.rows.find(entry => entry.id === id)
    if (!row || row.state !== 'failed') return
    await this.store({ kind: 'inquiry-send-state', id, state: 'queued', reason: '' })
    this.retries.delete(id)
    await this.reload(); this.publish(); this.kick()
  }
  async discard(id: string): Promise<void> {
    // As a chat's «전송 취소» (outbox.ts cancelPlan): the row always goes; an upload stops, a send on its way is not recalled.
    this.cancelled.add(id); this.uploading.get(id)?.abort.abort()
    await this.store({ kind: 'inquiry-send-remove', id })
    this.retries.delete(id)
    await this.reload(); this.publish(); this.kick()
  }
  // A room that was deleted takes what was still going into it (TA deleteDialog takes a dialog's sending messages with
  // it). B484: the one place for it, entered when this device deletes the room (channel-inquiries.ts deleteRoom), when
  // the server's lists no longer hold a room and the server says it is gone (forgetGoneRooms), and when sending into it
  // is answered that the room is missing (attempt).
  async forgetRoom(inquiryId: string): Promise<void> {
    const gone = this.rows.filter(row => row.inquiryId === inquiryId)
    if (!gone.length) return
    for (const upload of this.uploading.values()) if (upload.inquiryId === inquiryId) upload.abort.abort()
    await this.store({ kind: 'inquiry-send-forget-room', inquiryId })
    for (const row of gone) { this.retries.delete(row.id); this.sendingMedia?.forget(row.id) }
    await this.reload(); this.publish()
  }
  // B484: rooms this device still has messages for and that the server's room lists (InquiryRows) no longer hold — deleted
  // on another device or by the other side while this one was off or elsewhere. A room may also have been pushed out of
  // a full list, so each is read once and forgotten only when the server says it is not there; an unanswered read keeps
  // it for the next list. A room deleted and made again under the same id before this device hears of it keeps what was
  // queued, as Telegram's chat does when it learns of the deletion only after it was opened again.
  private readonly checking = new Set<string>()
  async forgetGoneRooms(listed: ReadonlySet<string>, exists: (inquiryId: string) => Promise<boolean>): Promise<void> {
    if (!this.loaded) return
    const candidates = [...new Set(this.rows.map(row => row.inquiryId))].filter(id => !listed.has(id) && !this.checking.has(id))
    for (const inquiryId of candidates) {
      this.checking.add(inquiryId)
      try { if (!await exists(inquiryId)) await this.forgetRoom(inquiryId) }
      catch { /* Not known: kept, and asked again with the next list. */ }
      finally { this.checking.delete(inquiryId) }
    }
  }
  // The connection went: what is in flight stops and waits as it is.
  pause(): void {
    this.generation.abort(); this.generation = new AbortController()
    this.retries.clear(); this.unschedule(); this.publish()
  }
  // The connection is back: everything waiting goes at once.
  resume(): void { this.kick() }
  // The network is back (reachability.ts): a message waiting out its wait goes now, and its waits start over.
  retryNow(): void { this.retries.clear(); this.unschedule(); this.kick() }
  async close(): Promise<void> {
    this.closed = true; this.pause()
    if (this.again) clearTimeout(this.again)
    if (this.expiry) clearTimeout(this.expiry)
    await this.task?.catch(() => {}); await Promise.all([...this.uploading.values()].map(upload => upload.task))
  }
  private unschedule(): void { if (this.wake) { clearTimeout(this.wake); this.wake = null } }
  private connected(): boolean { try { this.allowed(); return true } catch { return false } }
  private active(signal: AbortSignal): boolean { return !this.closed && !this.failed && !signal.aborted && !this.auth.signal.aborted && this.connected() }
  private kick(): void {
    if (!this.loaded || !this.active(this.generation.signal)) return
    if (this.task) { this.rerun = true; return }
    const task = this.drain(this.generation.signal)
    this.task = task
    void task.catch(() => {}).finally(() => {
      if (this.task !== task) return
      this.task = null; this.busy = null; this.publish()
      if (this.rerun) { this.rerun = false; this.kick() }
    })
  }
  // The next message that may go: the first waiting one of each room, unless it is still waiting out a retry. One whose
  // file is not up yet is passed over.
  private next(now: number): StoredInquirySend | null {
    const held = new Set<string>()
    for (const row of this.rows) {
      if (row.state !== 'queued' || goingUp(row) || held.has(row.inquiryId)) continue
      if ((this.retries.get(row.id)?.at ?? 0) > now) { held.add(row.inquiryId); continue }
      return row
    }
    return null
  }
  // One file at a time in a room, the first; not before what was written ahead of it has gone, so the order stays.
  private startUploads(now: number, signal: AbortSignal): void {
    const seen = new Set([...this.uploading.values()].map(upload => upload.inquiryId))
    for (const row of this.rows) {
      if (row.state !== 'queued' || seen.has(row.inquiryId)) continue
      seen.add(row.inquiryId)
      if (!goingUp(row) || (this.retries.get(row.id)?.at ?? 0) > now || this.uploading.size >= maxUploads) continue
      const abort = new AbortController()
      const entry = { inquiryId: row.inquiryId, abort, task: Promise.resolve() }
      this.uploading.set(row.id, entry)
      entry.task = this.upload(row, AbortSignal.any([signal, abort.signal])).catch(() => { /* store failures are reported by store() */ }).finally(() => {
        this.uploading.delete(row.id); this.publish(); this.kick()
      })
    }
  }
  private schedule(now: number): void {
    const due = this.rows.filter(row => row.state === 'queued').map(row => this.retries.get(row.id)?.at ?? 0).filter(at => at > now)
    this.unschedule()
    if (due.length) this.wake = setTimeout(() => { this.wake = null; this.kick() }, Math.max(50, Math.min(...due) - now))
  }
  private async drain(signal: AbortSignal): Promise<void> {
    while (this.active(signal)) {
      // O4: while the account is suspended no room's message goes; it looks again at the end (as outbox.ts drain).
      if (Date.now() < this.holdUntil) {
        this.unschedule(); this.wake = setTimeout(() => { this.wake = null; this.kick() }, Math.max(50, this.holdUntil - Date.now()))
        return
      }
      // One look at the clock for the whole step: with two, a wait that ended between them was not over for the first and over
      // for the second, so nothing went and nothing was set to wake the queue.
      const now = Date.now()
      this.startUploads(now, signal)
      const row = this.next(now)
      if (!row) { this.schedule(now); return }
      this.busy = row.id; this.publish()
      await this.attempt(row, signal)
      this.busy = null
      await this.reload()
      this.publish()
    }
  }
  // B246 (contracts/B195-B210-stickers.md «다시 보내는 id·문의방»): the same refused reference, by the bytes the account
  // finds for it (the set's file, else the server's copy), stays where it is and goes again; with none to be had it
  // stays refused, saying so for a sticker.
  stickerBytes: ((ref: { id: string; kind: 'png' | 'gif' | 'mp4'; setId?: string }) => Promise<Uint8Array | null>) | null = null
  stickerReferenceOff: (() => void) | null = null
  private async stickerToBytes(row: StoredInquirySend, reason: string): Promise<void> {
    if (reason === 'STICKER_REFERENCE_OFF') this.stickerReferenceOff?.()
    const message = row.message, id = String(message.stickerId), kind = message.stickerKind
    const ref = (kind === 'png' || kind === 'gif' || kind === 'mp4') ? { id, kind, ...(typeof message.stickerSetId === 'string' ? { setId: message.stickerSetId } : {}) } as const : null
    const bytes = ref ? await this.stickerBytes?.(ref).catch(() => null) ?? null : null
    if (!ref || !bytes || createHash('sha256').update(bytes).digest('hex') !== ref.id) {
      await this.store({ kind: 'inquiry-send-state', id: row.id, state: 'failed', reason: tr('이 스티커를 보내지 못했습니다. 스티커를 다시 골라 보내 주세요.') })
      return
    }
    const { stickerId: _id, stickerKind: _kind, stickerSetId: _set, ...rest } = message
    const payload = { message: { ...rest, mediaWidthPx: stickerSidePx, mediaHeightPx: stickerSidePx }, preview: row.preview,
      media: { extension: ref.kind, noun: tr('스티커'), urlInText: false, size: bytes.byteLength, sha256: ref.id, md5: createHash('md5').update(bytes).digest('base64') } }
    await this.store({ kind: 'inquiry-send-sticker-bytes', id: row.id, payload, bytes })
  }
  private async upload(row: StoredInquirySend, signal: AbortSignal): Promise<void> {
    const validate = (): void => { signal.throwIfAborted(); this.allowed() }, media = row.media!
    try {
      const bytes = await this.store<Uint8Array | null>({ kind: 'inquiry-send-media', id: row.id })
      if (signal.aborted) return
      if (!bytes || bytes.byteLength !== media.size) throw new UploadRefused(tr('보낼 파일을 찾지 못했습니다. 삭제한 뒤 다시 보내 주세요.'))
      let url: string, place = this.places.get(row.id)
      if (!place) {
        const bucket = media.bucket ?? await this.store<UploadBucket>({ kind: 'inquiry-send-place', id: row.id, bucket: await this.seoulUpload().catch(() => false) ? seoulBucket : storageBucket })
        if (signal.aborted) { bytes.fill(0); return }
        place = { session: '', bucket }; this.places.set(row.id, place)
      }
      try { url = await this.network.upload({ inquiryId: row.inquiryId, messageId: row.id, bytes, extension: media.extension, noun: media.noun, sha256: media.sha256, md5: media.md5 }, signal, validate, place) }
      finally { bytes.fill(0) }
      if (signal.aborted) return
      await this.store({ kind: 'inquiry-send-uploaded', id: row.id, url })
      this.retries.delete(row.id)
    } catch (error) { await this.notGone(row, 'upload', error, signal) }
    await this.reload()
  }
  private async attempt(row: StoredInquirySend, signal: AbortSignal): Promise<void> {
    const validate = (): void => { signal.throwIfAborted(); this.allowed() }
    try {
      const url = row.mediaUrl
      const payload = { ...row.message, inquiryId: row.inquiryId, clientMessageId: row.id, senderId: this.uid,
        ...(url ? { mediaUrl: url, ...(row.media?.urlInText ? { text: url } : {}) } : {}) }
      await this.network.send(payload, signal, validate)
      await this.store({ kind: 'inquiry-send-remove', id: row.id })
      this.retries.delete(row.id)
      if (this.cancelled.has(row.id)) return
      this.recent.set(row.id, { item: { id: row.id, inquiryId: row.inquiryId, kind: row.preview.kind, text: row.preview.text, at: row.createdAt, state: 'sent', reason: '', busy: false, ...this.mediaOf(row) }, until: Date.now() + sentVisibleMs })
      if (this.expiry) clearTimeout(this.expiry)
      this.expiry = setTimeout(() => { this.expiry = null; this.publish() }, sentVisibleMs + 50)
    } catch (error) { await this.notGone(row, 'send', error, signal) }
  }
  // What became of a try that did not go through: it waits and goes again, or is marked failed.
  private async notGone(row: StoredInquirySend, stage: 'upload' | 'send', error: unknown, signal: AbortSignal): Promise<void> {
    // The connection went while it was on its way: it waits as it is and goes when the connection is back.
    if (!this.active(signal) || this.cancelled.has(row.id)) return
    // Only a refusal for good fails the message; a busy or contended server, or a proof that had just expired, is
    // tried again like a lost connection (morse-callable.ts transientAnswers).
    const refused = (error instanceof MorseCallableFailure && error.delivery === 'answered' && !transientAnswers.has(error.status)) || error instanceof UploadRefused
    // B246: a sticker reference refused for its copy or the switch goes again by its bytes under the same id.
    if (refused && error instanceof MorseCallableFailure && stickerReferenceRefusals.has(error.reason) && typeof row.message.stickerId === 'string') {
      this.retries.delete(row.id)
      await this.stickerToBytes(row, error.reason)
      return
    }
    // B484: the room is not there any more (sendMorseInquiryMessage «Inquiry missing»): what was going into it goes
    // with it, instead of staying as failed messages of a room that does not exist.
    if (refused && stage === 'send' && error instanceof MorseCallableFailure && error.status === 'NOT_FOUND') {
      await this.forgetRoom(row.inquiryId)
      return
    }
    // Review 11-23 11:24 · 12:2x: a suspension the server names (details.reason 'SUSPENDED'), whatever its status.
    const named = error instanceof MorseCallableFailure && error.delivery === 'answered' && stage === 'send' && error.reason === suspendedRejection
    if (refused || named) {
      this.retries.delete(row.id)
      // Review 11-22 22:5x: the suspension comes as permission-denied «Sending suspended.» with no reason
      // (assertMessagePolicy, morse-release-authority.js:241 @8dffa83c), as «Membership required.» does; the account's
      // own user document tells them apart (send-suspension.ts). Before, it said to check the channel subscription.
      const unnamed = error instanceof MorseCallableFailure && stage === 'send' && error.status === 'PERMISSION_DENIED' && !error.reason
      if (named || unnamed) await this.suspension?.refresh(signal)
      const suspended = named || (unnamed && this.suspension?.held() === true)
      if (!this.active(signal)) return
      // Review 11-23 10:3x (O4): as the chat queue since 184eb7c (Android MessagingController.kt:5629-5635), the server
      // stored nothing, so the message stays queued and every inquiry room waits for the end and a second more.
      if (suspended) { this.holdUntil = Date.now() + (this.suspension?.resumeDelay() ?? 2000); return }
      await this.store({ kind: 'inquiry-send-state', id: row.id, state: 'failed',
        // #835: the server does not look at the subscription; it refuses a room one is out of, or a person who blocked — not told apart.
        reason: error instanceof UploadRefused ? error.message
          : stage !== 'send' || !(error instanceof MorseCallableFailure) ? tr('보내지 못했어요')
            // Whatever its status, a refusal the server names (a private channel's forward, a banned account) says that. One it does not
            // name may be a person who blocked (before 2-02): nothing more is said of it (#906).
            : /^[A-Z]/.test(error.reason) ? deliveryReason(error.reason) : tr('보내지 못했어요') })
      return
    }
    // O3: the callable's FLOOD_WAIT names its wait; that wait is used and not counted as a failed try.
    const told = callableWaitMs(error)
    const attempt = (this.retries.get(row.id)?.attempt ?? 0) + (told ? 0 : 1)
    const delay = told || inquiryRetryDelay(attempt)
    recordRetry('inquiry', stage, error, delay)
    this.retries.set(row.id, { attempt, at: Date.now() + delay })
  }
}
// The type of the bytes an inquiry message carries, by the extension it is stored under.
function inquiryContentType(extension: InquirySendMedia['extension']): string {
  return { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', mp4: 'video/mp4', mov: 'video/quicktime', bin: 'application/octet-stream', m4a: 'audio/mp4' }[extension]
}
