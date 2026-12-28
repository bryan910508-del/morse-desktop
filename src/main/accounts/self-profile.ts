import type { ChannelCreationOwner } from '../../shared/channel-creation'
import type { BioEdit, BioSaveResult, ProfileSnapshot, SelfProfile } from '../../shared/profile'
import { FirestoreReader, ProfileWriteFailure, type ReadCredentials } from '../network/firestore-rpc'
import { boolField, documents, documentVersion, stringField, type FirestoreDocument } from '../network/firestore-values'
import { notifyKindsFromFields } from '../../shared/notify-kinds'
import { ProfilePhoto } from './profile-photo'
import type { ProfileNameEdit, ProfileNameSaveResult } from '../../shared/profile-name'
import { ProfileDisplayWriteFailure, type ProfileDisplayEdit } from '../network/profile-display-write'
import type { ProfilePhotoClear, ProfilePhotoClearResult } from '../../shared/profile-photo-clear'
import { ProfilePhotoUpload } from './profile-photo-upload'
import type { ProfileUploadCommand, ProfileUploadState } from '../storage/profile-photo-upload-table'
import type { BackgroundPhotoOwner } from '../platform/background-photos'
import type { PrivacyRule } from '../../shared/account-tools'
import { tr } from '../../shared/i18n'
import { userpicCacheFor } from './userpic-cache'
import { personalChannelIdField } from './personal-channel'

function photoSource(doc: FirestoreDocument): string {
  const raw = doc.fields.photoURL?.stringValue
  return raw === undefined ? '' : typeof raw === 'string' && raw.length <= 10000 ? raw : 'invalid'
}

// users/{me}.privacy.lastSeen, everybody when nothing is stored (account-tools.ts privacyRule reads the same).
export function lastSeenRuleOf(doc: FirestoreDocument): PrivacyRule {
  type Value = { stringValue?: unknown; mapValue?: { fields?: Record<string, Value> }; arrayValue?: { values?: Value[] } }
  const rule = (doc.fields as Record<string, Value>).privacy?.mapValue?.fields?.lastSeen?.mapValue?.fields, mode = rule?.mode?.stringValue
  const ids = (value: Value | undefined): string[] => (value?.arrayValue?.values ?? []).map(item => item.stringValue).filter((item): item is string => typeof item === 'string').slice(0, 200)
  return { mode: mode === 'contacts' || mode === 'nobody' ? mode : 'everybody', alwaysShareWith: ids(rule?.alwaysShareWith), neverShareWith: ids(rule?.neverShareWith) }
}

// #861: how long a write whose answer never came may still be carried out (its deadline, 30 s, and a little), and how soon a reading that failed is tried again.
const writeLife = 32000, lookAgain = 60000
type Kind = 'name' | 'bio' | 'clear-photo'
interface Unanswered { value: string; version: string; sentAt: number; saved: string; refused: string }
const written = (kind: Kind, doc: FirestoreDocument): string => kind === 'clear-photo' ? photoSource(doc) : stringField(doc.fields, kind === 'name' ? 'displayName' : 'bio', 512)

export class SelfProfileSession {
  private reader: FirestoreReader | null = null
  private doc: FirestoreDocument | null = null
  private connected = false
  private locked = false
  private closed = false
  private generation = 0
  private job: Promise<BioSaveResult> | null = null
  private displayAbort: AbortController | null = null
  private readonly unanswered = new Map<Kind, Unanswered>()
  private settling: ReturnType<typeof setTimeout> | undefined
  private value: Omit<ProfileSnapshot, 'photo' | 'photoUpload'> = { status: 'loading', profile: null, message: '', saving: false, result: 'none', resultMessage: '' }
  private readonly photo: ProfilePhoto
  readonly photoUpload: ProfilePhotoUpload
  // Whom this account shows its last seen to, as last read; null until its document is first read.
  lastSeenRule: PrivacyRule | null = null
  // The address of my own picture now, for the album this device keeps.
  get photoAddress(): string {
    const raw = this.doc ? photoSource(this.doc) : ''
    return raw && raw !== 'invalid' ? raw : ''
  }
  constructor(private readonly uid: string, private readonly auth: ReadCredentials, private readonly changed: () => void, store: (command: ProfileUploadCommand, validate?: () => void) => Promise<ProfileUploadState>,
    // My own picture belongs to the same album this device keeps of everyone's (ProfilePhotoHistory).
    private readonly seen: (uid: string, raw: string) => void = () => {},
    // What became of a save that could not be told when it ended (#861).
    private readonly told: (saved: boolean, message: string) => void = () => {},
    private readonly open: () => FirestoreReader = () => new FirestoreReader(auth)) {
    this.photo = new ProfilePhoto(uid, auth, () => this.publish())
    this.photoUpload = new ProfilePhotoUpload(uid, auth, store, {
      validate: version => this.photoGuard(version), changed: () => { this.publish(); this.settle() }, completed: () => this.restart(),
      apply: (photoId, url, version, signal, beforeCommit) => {
        this.photoGuard(version)
        const reader = this.reader!, generation = this.generation
        return reader.saveProfileDisplay(uid, { kind: 'photo', edit: { version }, photoId, url }, signal, () => {
          this.photoGuard(version)
          if (this.reader !== reader || this.generation !== generation) throw new Error(tr('프로필 연결이 변경되었습니다.'))
        }, beforeCommit)
      }
    })
    void Promise.resolve().then(() => this.photoUpload.load()).catch(() => {})
  }
  get snapshot(): ProfileSnapshot { return { ...this.value, profile: this.value.profile ? { ...this.value.profile } : null, photo: this.photo.snapshot, saving: this.value.saving || this.photoUpload.busy, photoUpload: this.photoUpload.snapshot } }
  private publish(): void { if (!this.closed) this.changed() }
  private decode(doc: FirestoreDocument): SelfProfile {
    if (doc.name !== `${documents}/users/${this.uid}` || boolField(doc.fields, 'accountDeleted')) throw new Error('Missing profile')
    const version = documentVersion(doc), userId = stringField(doc.fields, 'userId', 160)
    if (!version || !userId) throw new Error('Invalid profile')
    return { uid: this.uid, userId, displayName: stringField(doc.fields, 'displayName', 512) || userId,
      bio: stringField(doc.fields, 'bio', 500), personalChannelId: personalChannelIdField(doc.fields), premium: boolField(doc.fields, 'isPremium') || boolField(doc.fields, 'premium'), hasPhoto: typeof doc.fields.photoURL?.stringValue === 'string' && doc.fields.photoURL.stringValue.length > 0, notifyKinds: notifyKindsFromFields(doc.fields), version }
  }
  private invalidate(): void {
    this.displayAbort?.abort(); this.photoUpload.pause(); clearTimeout(this.settling); this.settling = undefined
    this.generation++; this.reader?.close(); this.reader = null; this.doc = null; this.photo.clear()
    this.value.profile = null; this.value.status = 'loading'; this.value.message = ''
  }
  connection(ready: boolean): void {
    if (this.closed) return
    this.connected = ready
    if (!ready) {
      this.invalidate(); this.publish()
    } else if (!this.reader) this.restart()
  }
  refresh(): void {
    if (this.closed || !this.connected || this.locked || this.job || this.photoUpload.busy) throw new Error(tr('지금은 할 수 없어요. 연결을 확인하고 잠시 후 다시 시도해 주세요.'))
    this.value.result = 'none'; this.value.resultMessage = ''; this.restart()
  }
  private restart(): void {
    this.invalidate()
    if (!this.connected || this.closed || this.auth.signal.aborted) { this.publish(); return }
    const generation = this.generation
    const current = (): boolean => !this.closed && this.generation === generation
    let reader: FirestoreReader
    try { reader = this.open(); this.reader = reader }
    catch {
      this.value.status = 'error'; this.value.message = tr('프로필 연결을 준비하지 못했습니다. 앱 설치 파일을 확인해 주세요.')
      this.publish(); return
    }
    // The account's own picture as last confirmed is drawn while its profile is read again.
    const cache = userpicCacheFor(this.auth), known = cache?.known(`user:${this.uid}`)
    if (known && !this.locked) void this.photo.select(known)
    reader.watch({ documents: { documents: [`${documents}/users/${this.uid}`] } }, this.auth.signal, {
      snapshot: rows => {
        if (!current()) return
        try {
          const doc = rows.get(`${documents}/users/${this.uid}`)
          if (!doc) throw new Error('Missing profile')
          const profile = this.decode(doc)
          this.doc = doc; this.lastSeenRule = lastSeenRuleOf(doc); this.value.profile = profile; this.value.status = 'ready'; this.value.message = ''
          const raw = photoSource(doc)
          if (raw !== 'invalid') cache?.confirm(`user:${this.uid}`, raw || null)
          if (raw && raw !== 'invalid') this.seen(this.uid, raw)
          if (!this.locked) void this.photo.select(raw)
        } catch {
          this.doc = null; this.photo.clear(); this.value.profile = null; this.value.status = 'error'
          this.value.message = tr('프로필을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.')
        }
        this.publish(); this.settle()
      },
      // A stream renewal or network retry reads the profile again; the menu keeps it until then.
      reconnecting: () => {},
      state: (state, error) => {
        if (!current() || state === 'ready') return
        this.doc = null; this.photo.clear(); this.value.profile = null
        this.value.status = state === 'error' ? 'error' : 'loading'
        this.value.message = error ? tr('프로필을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.') : ''
        this.publish()
      }
    }, 1)
  }
  // #861: a save whose answer never came was left at that, and shut out every save after it until the app was opened again. What became of it is read
  // from the server instead: there as it was written — saved; the profile changed in another way, or as it was once the write can no longer be carried
  // out — not. (The write names the version it changes, so one that finds another can never land.)
  private settle(): void {
    clearTimeout(this.settling); this.settling = undefined
    const reader = this.reader
    if (this.closed || !this.connected || !reader || !this.doc || this.value.status !== 'ready') return
    this.answer(this.doc, 0)
    const photo = this.photoUpload.unanswered, sent = [...this.unanswered.values(), ...(photo ? [photo] : [])].map(save => save.sentAt)
    if (sent.length) this.settling = setTimeout(() => { void this.look(reader) }, Math.max(0, Math.min(...sent) + writeLife - Date.now()))
  }
  private async look(reader: FirestoreReader): Promise<void> {
    const readAt = Date.now()
    const doc = await reader.getDocument(`${documents}/users/${this.uid}`, this.auth.signal).catch(() => null)
    // The connection began anew meanwhile: its own first reading settles it.
    if (this.closed || this.reader !== reader) return
    if (!doc) { clearTimeout(this.settling); this.settling = setTimeout(() => { void this.look(reader) }, lookAgain); return }
    this.answer(doc, readAt)
    if (this.doc && documentVersion(this.doc) !== documentVersion(doc)) this.restart(); else this.settle()
  }
  // readAt: when this reading began; 0 for the profile being listened to, which may be from before the write ran out.
  private answer(doc: FirestoreDocument, readAt: number): void {
    const version = documentVersion(doc)
    for (const [kind, save] of [...this.unanswered]) {
      const there = written(kind, doc) === save.value
      if (!there && version === save.version && readAt < save.sentAt + writeLife) continue
      this.unanswered.delete(kind)
      const message = there ? save.saved : save.refused
      if (this.value.result === 'uncertain') { this.value.result = there ? 'saved' : 'rejected'; this.value.resultMessage = message; this.publish() }
      this.told(there, message)
    }
    const photo = this.photoUpload.unanswered, there = photo?.url === photoSource(doc)
    if (!photo || (!there && readAt < photo.sentAt + writeLife)) return
    void this.photoUpload.answered(there).then(() => { if (photo.here) this.told(there, there ? tr('프로필 사진을 바꿨습니다.') : tr('프로필 사진을 바꾸지 못했습니다.')) }).catch(() => {})
  }
  private unclear(kind: Kind, save: Unanswered): { status: 'uncertain'; message: string } {
    this.unanswered.set(kind, save)
    return { status: 'uncertain', message: kind === 'clear-photo' ? tr('결과를 확인하고 있습니다.') : tr('저장 결과를 확인하고 있습니다.') }
  }
  setLocked(locked: boolean): void {
    this.locked = locked
    if (locked) { this.displayAbort?.abort(); this.photoUpload.pause() }
    if (locked) this.photo.clear()
    else if (this.doc && this.value.status === 'ready') this.photo.select(photoSource(this.doc))
    this.publish()
  }
  photoResponse(token: string, request: Request): Response {
    return this.closed || this.locked || this.value.status !== 'ready' ? new Response(null, { status: 403 }) : this.photo.response(token, request)
  }
  private photoGuard(version?: string): void {
    if (this.closed || this.locked || !this.connected || this.job || !this.reader || !this.doc || this.value.status !== 'ready' ||
      (version !== undefined && this.value.profile?.version !== version)) throw new Error(tr('최신 프로필과 계정 연결을 확인해 주세요.'))
  }
  photoPreparation(version: string): BackgroundPhotoOwner {
    const generation = this.generation
    const validate = (): void => {
      this.photoGuard(version)
      if (this.photoUpload.blocked || generation !== this.generation) throw new Error(tr('사진 대기 작업을 마친 뒤 다시 선택해 주세요.'))
    }
    validate()
    return { key: JSON.stringify(['profile', this.uid, generation]), validate, load: async () => null }
  }
  channelCreationOwner(): ChannelCreationOwner {
    this.photoGuard()
    const profile = this.value.profile!, doc = this.doc!, photo = doc.fields.photoURL
    if (photo && photo.nullValue === undefined && (typeof photo.stringValue !== 'string' || photo.stringValue.length > 10000)) throw new Error(tr('현재 프로필 사진 정보를 확인해 주세요.'))
    const publicKey = stringField(doc.fields, 'publicKey', 16000)
    if (!profile.displayName.trim() || profile.displayName.length > 512) throw new Error(tr('현재 소유자 표시 이름을 확인해 주세요.'))
    return { ownerId: this.uid, profileVersion: profile.version, ownerInfo: { userId: profile.userId, displayName: profile.displayName, photoURL: typeof photo?.stringValue === 'string' ? photo.stringValue : '', publicKey } }
  }
  commentAuthor(): { authorId: string; authorName: string; authorPhotoURL: string | null; profileVersion: string } {
    this.photoGuard()
    const profile = this.value.profile!, doc = this.doc!, photo = doc.fields.photoURL
    if (photo && photo.nullValue === undefined && (typeof photo.stringValue !== 'string' || photo.stringValue.length > 10000)) throw new Error(tr('현재 프로필 사진 정보를 확인해 주세요.'))
    return { authorId: this.uid, authorName: profile.displayName, authorPhotoURL: typeof photo?.stringValue === 'string' && photo.stringValue ? photo.stringValue : null, profileVersion: profile.version }
  }
  copyId(): string {
    if (this.closed || this.locked || this.value.status !== 'ready' || !this.value.profile) throw new Error(tr('최신 프로필을 확인한 뒤 복사해 주세요.'))
    return `@${this.value.profile.userId}`
  }
  async save(edit: BioEdit): Promise<BioSaveResult> {
    const doc = this.doc, reader = this.reader, generation = this.generation
    if (this.closed || this.locked || this.job || this.photoUpload.busy || !doc || !reader || this.value.status !== 'ready' || this.value.profile?.version !== edit.version) throw new Error(tr('최신 프로필을 불러온 뒤 소개를 다시 저장해 주세요.'))
    this.unanswered.delete('bio'); let sentAt = 0
    this.value.saving = true; this.value.result = 'none'; this.value.resultMessage = ''; this.publish()
    const task = (async (): Promise<BioSaveResult> => {
      let result: BioSaveResult
      try { await reader.saveBio(this.uid, doc, edit.bio, this.auth.signal, () => { sentAt = Date.now() }); result = { status: 'saved', message: tr('서버에 소개를 저장했습니다.') } }
      catch (error) {
        const refused = error instanceof ProfileWriteFailure && !error.uncertain
        result = refused ? { status: 'rejected', message: error.message }
          : this.unclear('bio', { value: edit.bio, version: edit.version, sentAt: sentAt || Date.now(), saved: tr('서버에 소개를 저장했습니다.'), refused: tr('소개를 저장하지 못했습니다.') })
      }
      if (!this.closed) {
        this.value.result = result.status; this.value.resultMessage = result.message
        if (result.status === 'saved' && generation === this.generation) this.restart()
        else this.publish()
      }
      return result
    })()
    this.job = task
    try { return await task }
    finally { if (this.job === task) { this.job = null; this.value.saving = false; this.publish(); this.settle() } }
  }
  saveName(edit: ProfileNameEdit): Promise<ProfileNameSaveResult> { return this.saveDisplay({ kind: 'name', edit }) }
  clearPhoto(edit: ProfilePhotoClear): Promise<ProfilePhotoClearResult> {
    if (!this.value.profile?.hasPhoto) throw new Error(tr('현재 사진이 없습니다. 최신 프로필을 확인해 주세요.'))
    return this.saveDisplay({ kind: 'clear-photo', edit })
  }
  private async saveDisplay(change: Exclude<ProfileDisplayEdit, { kind: 'photo' }>): Promise<ProfileNameSaveResult> {
    const edit = change.edit
    const reader = this.reader, generation = this.generation
    if (this.closed || this.locked || !this.connected || this.job || this.photoUpload.busy || !reader || !this.doc || this.value.status !== 'ready' ||
      this.value.profile?.version !== edit.version) throw new Error(tr('최신 프로필을 불러온 뒤 변경 내용을 다시 확인해 주세요.'))
    const controller = new AbortController()
    this.displayAbort = controller
    const validate = (): void => {
      controller.signal.throwIfAborted()
      if (this.closed || this.locked || !this.connected || generation !== this.generation || this.reader !== reader ||
        this.value.status !== 'ready' || this.value.profile?.version !== edit.version) throw new Error(tr('프로필이 변경되었습니다.'))
    }
    const saved = change.kind === 'name' ? tr('이름을 저장했습니다. 대화 상대에게는 잠시 뒤 바뀐 이름이 보여요.') : tr('프로필 사진을 제거했습니다. 기존 사진 파일과 모바일 기록은 보존됩니다.')
    this.unanswered.delete(change.kind); let sentAt = 0
    this.value.saving = true; this.value.result = 'none'; this.value.resultMessage = ''; this.publish()
    const task = (async (): Promise<ProfileNameSaveResult> => {
      let result: ProfileNameSaveResult
      try {
        await reader.saveProfileDisplay(this.uid, change, controller.signal, validate, async () => { sentAt = Date.now() })
        // B481 ③: only this account's profile is written; the copies others read follow from the server (1–7 s).
        result = { status: 'saved', message: saved }
      } catch (error) {
        const refused = error instanceof ProfileDisplayWriteFailure && !error.uncertain
        result = refused ? { status: 'rejected', message: error.message }
          : this.unclear(change.kind, { value: change.kind === 'name' ? change.edit.displayName : '', version: edit.version, sentAt: sentAt || Date.now(), saved,
            refused: change.kind === 'name' ? tr('이름을 저장하지 못했습니다.') : tr('프로필 사진을 삭제하지 못했습니다.') })
      }
      if (!this.closed) {
        this.value.result = result.status; this.value.resultMessage = result.message
        if (result.status === 'saved' && generation === this.generation) this.restart()
        else this.publish()
      }
      return result
    })()
    this.job = task
    try { return await task }
    finally {
      if (this.displayAbort === controller) this.displayAbort = null
      if (this.job === task) { this.job = null; this.value.saving = false; this.publish(); this.settle() }
    }
  }
  async close(): Promise<void> { this.closed = true; this.connected = false; this.invalidate(); await this.job; await this.photoUpload.close() }
}
