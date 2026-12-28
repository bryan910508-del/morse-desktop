import type { ChannelSubscribersSelection, ChannelSubscribersSnapshot, ChannelSubscriberRow } from '../../shared/channel-subscribers'
import { comparePosition } from '../../shared/model'
import { identifier } from '../../shared/validation'
import type { FirestoreReader, ReadCredentials } from '../network/firestore-rpc'
import { documents, childId, documentVersion, stringField, timestamp, type FirestoreDocument } from '../network/firestore-values'
import type { PeoplePhotoResolver } from './channel-people-photos'
import { LivePages } from './live-pages'
import { tr } from '../../shared/i18n'

export class ChannelSubscribersReader {
  // Photos of the people listed, from the photo address this record keeps (see ChannelPeoplePhotos).
  people: PeoplePhotoResolver | null = null
  // #598: whose Morse ID is shown (ContactsSession.showsId); anyone else's stays here, as iOS's «@••••••» (ChannelSubscribersView).
  idShown: ((uid: string) => boolean) | null = null
  // #596: a friend's ID where the server has emptied this list's copy of it.
  idOf: ((uid: string) => string) | null = null
  private photos = new Map<string, string>()
  private readonly pages = new LivePages('subscribers')
  private live = new Map<string, FirestoreDocument>()
  private value: ChannelSubscribersSnapshot | null = null
  private reader: FirestoreReader | null = null
  private stop: (() => void) | null = null
  private generation = 0
  constructor(private readonly uid: string, private readonly auth: ReadCredentials,
    private readonly source: (id: string) => { doc: FirestoreDocument; reader: FirestoreReader }, private readonly changed: () => void) {}
  private validate(channelId: string): ReturnType<ChannelSubscribersReader['source']> {
    this.auth.signal.throwIfAborted()
    const source = this.source(channelId)
    if ((this.reader && this.reader !== source.reader) || stringField(source.doc.fields, 'ownerId', 160) !== this.uid) throw new Error('Channel owner unavailable')
    return source
  }
  get snapshot(): ChannelSubscribersSnapshot | null {
    if (!this.value) return null
    try { this.validate(this.value.channelId); return { ...this.value, rows: this.value.rows.map(row => ({ ...row, handle: this.idShown?.(row.uid) ? row.handle || (this.idOf?.(row.uid) ?? '') : '••••••', photo: this.people?.(row.uid, this.photos.get(row.uid) ?? null) ?? null, subscribed: row.subscribed ? { ...row.subscribed } : null })) } }
    catch { return { ...this.value, status: 'blocked', rows: [], more: false, message: tr('지금은 이 목록을 볼 수 없어요. 채널을 다시 열어 주세요.') } }
  }
  open(request: ChannelSubscribersSelection): void {
    this.clear(); this.value = { ...request, status: 'loading', rows: [], more: false, message: '' }
    let source: ReturnType<ChannelSubscribersReader['validate']>
    try { source = this.validate(request.channelId); this.reader = source.reader }
    catch { this.value.status = 'blocked'; this.value.message = tr('지금은 이 목록을 볼 수 없어요. 채널을 다시 열어 주세요.'); this.changed(); return }
    const parent = `${documents}/channels/${request.channelId}`, generation = this.generation
    this.pages.clear(); this.pages.open(parent)
    const current = () => generation === this.generation && this.value?.requestId === request.requestId
    // No timestamp ordering: legacy records without subscribedAt remain visible.
    this.stop = source.reader.watch({ query: { parent, structuredQuery: { from: [{ collectionId: 'subscribers' }], limit: { value: 101 } } } }, this.auth.signal, {
      snapshot: rows => {
        if (!current() || !this.value) return
        try {
          this.validate(request.channelId)
          this.live = new Map(rows); this.show(request.channelId)
        } catch { this.value.status = 'error'; this.value.rows = []; this.value.more = false; this.value.message = tr('불러오지 못했어요. 잠시 후 다시 시도해 주세요.') }
        this.changed()
      },
      // What was read stays while the stream is started again (it is every channel's: channels.ts), as the comments do.
      reconnecting: () => {},
      state: (state, error) => {
        if (!current() || !this.value || state === 'ready') return
        this.value.status = state; this.value.rows = []; this.value.more = false
        this.value.message = state === 'loading' ? tr('구독자 목록 연결을 확인하고 있습니다.') : error?.code === 'index' ? tr('불러오지 못했어요. 잠시 후 다시 시도해 주세요.') : tr('불러오지 못했어요. 잠시 후 다시 시도해 주세요.')
        this.changed()
      }
    }, 101, 1024 * 1024, undefined, { shared: true })
    this.changed()
  }
  private show(channelId: string): void {
    const parent = `${documents}/channels/${channelId}`, photos = new Map<string, string>()
    const values: ChannelSubscriberRow[] = [...this.pages.rows(this.live)].map(([name, doc]) => {
      if (name !== doc.name) throw new Error('Invalid subscriber scope')
      const uid = identifier(childId(name, `${parent}/subscribers`))
      if (doc.fields.uid !== undefined && stringField(doc.fields, 'uid', 160) !== uid) throw new Error('Subscriber identity conflict')
      let subscribed: ChannelSubscriberRow['subscribed'] = null, version: string | null = null
      try { if (doc.fields.subscribedAt?.timestampValue) subscribed = timestamp(doc.fields.subscribedAt.timestampValue, uid) } catch { /* Unknown time is not replaced by now. */ }
      try { version = documentVersion(doc) } catch { /* Readable cached information does not authorize edits. */ }
      const cached = (key: string, max: number): string | null => { try { return stringField(doc.fields, key, max).trim() || null } catch { return null } }
      const photo = cached('photoURL', 10000)
      if (photo) photos.set(uid, photo)
      return { uid, version, name: cached('displayName', 512), handle: cached('userId', 160), subscribed }
    })
    values.sort((a, b) => a.subscribed && b.subscribed ? comparePosition(b.subscribed, a.subscribed) : a.subscribed ? -1 : b.subscribed ? 1 : a.uid.localeCompare(b.uid))
    this.value!.status = 'ready'; this.value!.rows = values; this.photos = photos; this.value!.message = ''; this.value!.more = this.pages.more
  }
  // Decide-73 A1: «더 보기» — the next page after the last subscriber read, so an owner can make anyone of them an admin.
  async more(requestId: string): Promise<void> {
    const value = this.value, reader = this.reader
    if (!value || value.requestId !== requestId || value.status !== 'ready' || !reader) return
    const generation = this.generation
    this.validate(value.channelId)
    if (!await this.pages.next(reader, this.auth.signal, () => generation === this.generation && this.value?.requestId === requestId)) return
    this.validate(value.channelId); this.show(value.channelId); this.changed()
  }
  prune(): void {
    if (!this.value) return
    try { this.validate(this.value.channelId) }
    catch {
      const request = this.value; this.clear()
      this.value = { requestId: request.requestId, channelId: request.channelId, status: 'blocked', rows: [], more: false, message: tr('지금은 이 목록을 볼 수 없어요. 채널을 다시 열어 주세요.') }
    }
  }
  dismiss(requestId: string): void { if (this.value?.requestId === requestId) { this.clear(); this.changed() } }
  // SR14 #3: the account left the window, whose own close is refused now for an account no longer active.
  leaveWindow(): void { if (this.value) this.dismiss(this.value.requestId) }
  clear(): void { this.generation++; this.stop?.(); this.stop = null; this.reader = null; this.value = null; this.pages.clear(); this.live = new Map() }
}
