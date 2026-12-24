import { ownText } from '../../shared/own-words'
import { randomUUID } from 'node:crypto'
import type { GroupPhotoUploadRequest, GroupPhotoUploadAction, GroupPhotoUploadGroup, GroupPhotoUploadSnapshot } from '../../shared/group-photo-upload'
import { profilePhotoBytes } from '../../shared/profile-photo-upload'
import { validateGroupPhotoRecord, type GroupPhotoUploadCommand, type GroupPhotoUploadRecord } from '../storage/group-photo-upload-table'
import { uploadGroupPhoto } from '../network/group-photo-upload-api'
import { GroupPhotoApplyFailure } from '../network/group-photo-apply'
import { FirestoreReader, type ReadCredentials } from '../network/firestore-rpc'
import { boolField, decodeDialog, documents, documentVersion, stringField, type FirestoreDocument } from '../network/firestore-values'
import { groupPhotoFields } from './group-photo'
import { tr } from '../../shared/i18n'
import { foreignError } from '../platform/foreign-error'
import { lineCut, UploadLine } from '../network/upload-again'

export class GroupPhotoUpload {
  // Review 11-30 18:0x ③: one record per group (tdesktop PeerPhoto::upload, api_peer_photo.cpp:331-356); one job at a time.
  private records: GroupPhotoUploadRecord[] = []
  private loaded = false
  private failed = false
  private closed = false
  private job: Promise<void> | null = null
  private abort: AbortController | null = null
  // Its upload goes on over a cut line, another chat being opened, and the message line going (#465).
  private readonly line = new UploadLine()
  private token = randomUUID()
  private message = ''
  private progress = 0
  private networkChat: string | null = null
  private remote = false
  constructor(private readonly uid: string, private readonly auth: ReadCredentials, private readonly allowed: () => void,
    private readonly source: (chatId: string, version?: string) => FirestoreDocument,
    private readonly store: (command: GroupPhotoUploadCommand, validate?: () => void) => Promise<GroupPhotoUploadRecord[]>, private readonly changed: () => void) {}
  blocked(chatId: string): boolean { return !this.loaded || this.failed || Boolean(this.job) || this.records.some(record => record.chatId === chatId) }
  private validate(): void { if (this.closed) throw new Error(tr('계정이 변경되었습니다.')); this.auth.signal.throwIfAborted(); this.allowed() }
  get snapshot(): GroupPhotoUploadSnapshot {
    let available = false
    try { this.validate(); available = true } catch { /* Local recovery remains available without ownership of the group. */ }
    const groups: GroupPhotoUploadSnapshot['groups'] = {}
    for (const photo of this.records) {
      let current: GroupPhotoUploadGroup['current'] = null
      try {
        if (available) { const doc = this.source(photo.chatId); current = { version: documentVersion(doc), title: decodeDialog(doc, this.uid).summary.title, hasPhoto: groupPhotoFields(doc).hasPhoto } }
      } catch { /* Local recovery remains available without ownership of the group. */ }
      groups[photo.chatId] = { current, pending: { id: photo.id, chatId: photo.chatId, title: photo.title, version: photo.version, stage: photo.stage,
        preview: available && this.loaded && !this.failed ? `morse://app/__group-photo-upload/${this.token}/${photo.id}` : null },
        message: photo.stage === 'committing' ? tr('이전 사진 적용 결과를 확인해야 합니다. 다시 적용하지 않고 현재 그룹 사진을 확인해 주세요.') : '' }
    }
    return { status: this.failed ? 'error' : this.loaded ? 'ready' : 'loading', busy: Boolean(this.job), progress: this.progress, groups, message: this.message }
  }
  private replace(records: GroupPhotoUploadRecord[]): void {
    try { for (const photo of records) validateGroupPhotoRecord(photo) } catch (error) { for (const photo of records) photo.bytes.fill(0); throw error }
    for (const photo of this.records) photo.bytes.fill(0)
    this.records = records; this.token = randomUUID()
  }
  private async change(command: GroupPhotoUploadCommand, validate?: () => void): Promise<void> {
    let validationFailed = false
    const check = validate ? (): void => { try { validate() } catch (error) { validationFailed = true; throw error } } : undefined
    try { this.replace(await this.store(command, check)) }
    catch (error) { if (!validationFailed) this.failed = true; throw error }
  }
  async refresh(): Promise<void> {
    await this.run(async signal => {
      await this.change({ kind: 'group-photo-upload-read' }, () => { signal.throwIfAborted(); this.validate() })
      this.loaded = true; this.failed = false
    })
  }
  async queue(request: GroupPhotoUploadRequest, bytes: Uint8Array): Promise<void> {
    if (this.blocked(request.chatId)) throw new Error(tr('이전 그룹 사진 기록을 먼저 확인해 주세요.'))
    profilePhotoBytes(bytes)
    await this.run(async signal => {
      await this.change({ kind: 'group-photo-upload-create', request, bytes }, () => {
        signal.throwIfAborted(); this.validate()
        if (decodeDialog(this.source(request.chatId, request.version), this.uid).summary.title !== request.title) throw new Error(tr('그룹 정보가 변경되었습니다.'))
      })
      this.message = tr('사진을 이 기기에 보관했습니다. 업로드한 뒤 최신 그룹 정보를 확인하고 대표 사진으로 적용해 주세요.')
    })
  }
  async action(action: GroupPhotoUploadAction): Promise<void> {
    const pending = this.records.find(record => record.id === action.id)
    if (!this.loaded || this.failed || !pending || pending.id !== action.id || pending.stage !== action.stage) throw new Error(tr('최신 그룹 사진 기록을 확인해 주세요.'))
    if (action.action === 'upload' && pending.stage !== 'upload') throw new Error(tr('업로드 대기 중인 사진을 선택해 주세요.'))
    if (action.action === 'apply' && (pending.stage !== 'ready' || !action.version)) throw new Error(tr('한 번 적용을 시작한 사진은 다시 적용하지 않습니다.'))
    await this.run(async signal => {
      const photo = { ...pending, bytes: new Uint8Array(pending.bytes) }
      const validate = (): void => { signal.throwIfAborted(); this.validate() }
      const uploadAllowed = (): void => { validate(); this.source(photo.chatId) }
      try {
        this.remote = action.action !== 'discard'
        if (action.action === 'upload' || action.action === 'apply') this.networkChat = photo.chatId
        if (action.action === 'discard') {
          await this.change({ kind: 'group-photo-upload-discard', id: photo.id, from: photo.stage }, validate)
          this.message = tr('이 기기의 사진 기록과 사본을 닫았습니다. 서버 사진과 진행한 적용은 취소하지 않습니다.'); return
        }
        if (action.action === 'check') { await this.check(photo, signal); return }
        if (action.action === 'upload') {
          this.progress = 0; uploadAllowed()
          const url = await this.line.run(signal, uploadAllowed, (part, allowed) => uploadGroupPhoto(this.auth, this.uid, photo, part, async session => {
            await this.change({ kind: 'group-photo-upload-state', id: photo.id, from: 'upload', stage: 'upload', session }, allowed); photo.session = session
          }, value => { this.progress = value; this.publish() }, allowed))
          await this.change({ kind: 'group-photo-upload-state', id: photo.id, from: 'upload', stage: 'ready', url }, uploadAllowed)
          this.message = tr('업로드를 확인했습니다. 최신 그룹 정보를 확인한 뒤 대표 사진 적용을 선택해 주세요.'); return
        }
        this.source(photo.chatId, action.version)
        const url = await this.line.run(signal, uploadAllowed, (part, allowed) => uploadGroupPhoto(this.auth, this.uid, photo, part, async () => { throw new Error(tr('업로드했던 사진이 없습니다.')) }, () => {}, allowed))
        if (!photo.url || url !== photo.url) throw new Error(tr('업로드한 사진 URL이 변경되었습니다. 기록을 닫고 다시 준비해 주세요.'))
        const reader = new FirestoreReader(this.auth)
        let outcome: 'confirmed' | 'rejected' | null = null
        try {
          await reader.applyUploadedGroupPhoto({ id: photo.id, chatId: photo.chatId, version: action.version!, url }, signal,
            () => { validate(); return this.source(photo.chatId, action.version) }, async () => {
              await this.change({ kind: 'group-photo-upload-state', id: photo.id, from: 'ready', stage: 'committing', version: action.version }, () => { validate(); this.source(photo.chatId, action.version) })
            })
          outcome = 'confirmed'
        } catch (error) {
          if (this.failed || this.records.find(record => record.id === photo.id)?.stage !== 'committing') throw error
          if (error instanceof GroupPhotoApplyFailure && !error.uncertain) outcome = 'rejected'
          else this.message = tr('사진이 적용되었을 수 있습니다. 자동으로 다시 적용하지 않습니다. 현재 그룹 사진을 확인해 주세요.')
        } finally { reader.close() }
        // An acknowledged remote write and its local receipt are separate.
        // If this write is uncertain, recovery retains committing, never ready.
        if (outcome) {
          await this.change({ kind: 'group-photo-upload-state', id: photo.id, from: 'committing', stage: outcome }, validate)
          this.message = outcome === 'confirmed' ? tr('대표 사진 적용 응답을 확인했습니다. 실제 표시는 최신 서버 정보를 따릅니다.') : tr('대표 사진 적용을 보내지 못했거나 서버가 거절했습니다. 최신 그룹에서 새 사진 기록을 준비해 주세요.')
        }
      } finally { this.networkChat = null; this.remote = false; photo.bytes.fill(0) }
    }, action.action === 'upload')
  }
  private async check(photo: GroupPhotoUploadRecord, signal: AbortSignal): Promise<void> {
    const reader = new FirestoreReader(this.auth)
    try {
      const doc = await reader.getDocument(`${documents}/chats/${photo.chatId}`, signal)
      signal.throwIfAborted(); this.validate()
      if (!doc) { this.message = tr('현재 그룹을 찾지 못했습니다. 이전 사진 적용의 성공·취소를 판정하지 않습니다.'); return }
      const group = decodeDialog(doc, this.uid).summary
      if (group.id !== photo.chatId || group.kind !== 'group' || boolField(doc.fields, 'isChannelDiscussion') || stringField(doc.fields, 'channelId', 160) || group.id.startsWith('channel_discuss_')) throw new Error('Group mismatch')
      const matches = Boolean(photo.url && stringField(doc.fields, 'photoURL', 10000) === photo.url && stringField(doc.fields, 'cachedPhotoURL', 10000) === photo.url)
      this.message = matches ? tr('현재 두 사진 필드가 준비한 사진을 가리킵니다. 이 조회를 이전 요청의 성공 응답으로 간주하지 않으며 다시 적용하지 않습니다.') : tr('현재 그룹 사진은 준비한 사진과 다릅니다. 이후 다른 변경이 있었을 수 있으므로 이전 요청의 성공·취소를 판정하지 않습니다.')
    } catch { this.message = tr('현재 그룹 사진을 조회하지 못했습니다. 권한·연결 문제일 수 있으며 이전 적용 결과와 구분합니다.') }
    finally { reader.close() }
  }
  private publish(): void { if (!this.closed) this.changed() }
  // uploading: the work is the upload, and what it says when its time is over is the upload's (review 11-21 23:0x #3).
  private async run(work: (signal: AbortSignal) => Promise<void>, uploading = false): Promise<void> {
    this.validate()
    if (this.job) throw new Error(tr('진행 중인 그룹 사진 작업을 마쳐 주세요.'))
    const abort = new AbortController(); this.abort = abort
    const signal = AbortSignal.any([abort.signal, this.auth.signal, AbortSignal.timeout(180000)])
    const task = Promise.resolve().then(() => { signal.throwIfAborted(); this.validate(); return work(signal) }); this.job = task; this.message = ''; this.publish()
    try { await task }
    // Review 11-21 21:4x #1: a dropped line, a timeout or a stop says the upload stopped, as a part refused does (…-upload-api.ts).
    catch (error) {
      const failure = foreignError(error) || lineCut(error) ? new Error(uploading ? tr('사진 업로드가 중단되었습니다. 연결을 확인한 뒤 다시 시도해 주세요.') : tr('그룹 사진 작업을 완료하지 못했습니다.')) : error instanceof Error && ownText(error) !== null ? error : new Error(tr('그룹 사진 작업을 완료하지 못했습니다.'))
      this.message = failure.message; throw failure
    }
    finally { if (this.job === task) this.job = null; if (this.abort === abort) this.abort = null; this.publish() }
  }
  prune(): void {
    if (this.networkChat) { try { this.validate(); this.source(this.networkChat) } catch { this.pause() } }
  }
  // Dialog refresh resets readers while keeping the account connected. Do not
  // cancel the local record load that starts during the same reconnect; every
  // local store command still validates the active account before dispatch.
  pause(): void { if (!this.line.cut() && this.remote) this.abort?.abort(); this.token = randomUUID() }
  response(token: string, request: Request): Response {
    try {
      this.validate()
      const [key, id] = token.split('/'), photo = this.records.find(record => record.id === id)
      if (!this.loaded || this.failed || key !== this.token || !photo || !['GET', 'HEAD'].includes(request.method)) throw new Error('Unavailable preview')
      return new Response(request.method === 'HEAD' ? null : new Uint8Array(photo.bytes), { headers: {
        'Content-Type': 'image/jpeg', 'Content-Length': String(photo.bytes.byteLength), 'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox"
      } })
    } catch { return new Response(null, { status: 403 }) }
  }
  async close(): Promise<void> { this.closed = true; this.abort?.abort(); this.pause(); await this.job?.catch(() => {}); this.replace([]) }
}
