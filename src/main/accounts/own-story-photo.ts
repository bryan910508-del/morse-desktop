import { randomUUID } from 'node:crypto'
import type { OwnStoryDetail } from '../../shared/own-stories'
import type { OwnStoryPhotoRequest, OwnStoryPhotoSnapshot } from '../../shared/own-story-photo'
import { backgroundImageInfo } from '../../shared/background-photo-bytes'
import { FirestoreReader, type ReadCredentials } from '../network/firestore-rpc'
import { documents } from '../network/firestore-values'
import { ownStoryCollections, ownStoryFromDocument } from '../network/own-story-document'
import { ownStoryPhotoPath } from '../media/own-story-photo-document'
import { downloadOwnStoryPhoto } from '../network/own-story-photo'
import { MediaGone } from '../network/granted-storage-read'
import { channelMediaResponse } from '../media/channel-media-response'
import { storyMediaKey, type StoryMediaCache } from './story-media-cache'
import { mediaCacheFor } from './media-cache'
import { recordStoryStep } from '../platform/story-diagnostics'
import { tr } from '../../shared/i18n'
import { idleTimeout, mediaIdleMs } from '../../shared/media-limits'
import { storyEnded, storyMediaLife } from '../network/story-clock'
// B408 S2: someone else's story is fetched only from the address its feed copy names; its document is never read.
// `gone`: the server says the picture is not there (B423) — the story was deleted.
export interface PeerStoryPhotoOptions { prefix: '__peer-story-photo' | '__peer-story-photo-audio-image'; cache?: StoryMediaCache; address(request: OwnStoryPhotoRequest): string | null; gone?(): void }
interface Selection { request: OwnStoryPhotoRequest; abort: AbortController; reader: FirestoreReader; token: string; path: string | null; watched: boolean; bytes: Buffer | null; mime: string; deadline: number }
export class OwnStoryPhoto {
  private selected: Selection | null = null
  private value: OwnStoryPhotoSnapshot | null = null
  private job: Promise<void> | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private closed = false
  constructor(private readonly uid: string, private readonly auth: ReadCredentials, private readonly source: (request: OwnStoryPhotoRequest) => OwnStoryDetail, private readonly changed: () => void, private readonly options?: PeerStoryPhotoOptions) {}
  private publish(): void { if (!this.closed) this.changed() }
  private validate(media: Selection, documentRequired = true): void {
    this.auth.signal.throwIfAborted(); media.abort.signal.throwIfAborted()
    if (this.closed || this.selected !== media || performance.now() >= media.deadline || (documentRequired && (!media.watched || !media.path))) throw new Error('Story photo lifetime changed')
    this.source(media.request)
  }
  get snapshot(): OwnStoryPhotoSnapshot | null {
    try { if (this.value) this.source(this.value); if (this.selected) this.validate(this.selected, this.value?.status === 'ready') }
    catch { return null }
    return this.value ? { ...this.value } : null
  }
  clear(): void {
    const media = this.selected; this.selected = null
    media?.abort.abort(); media?.reader.close(); media?.bytes?.fill(0)
    if (media) { media.bytes = null; media.path = null; media.watched = false }
    if (this.timer) clearTimeout(this.timer); this.timer = null; this.value = null
  }
  prune(): void { try { if (this.value) this.source(this.value); if (this.selected) this.validate(this.selected, this.value?.status === 'ready') } catch { this.clear() } }
  dismiss(selectionId: string): void { if (this.value?.selectionId === selectionId) { this.clear(); this.publish() } }
  load(request: OwnStoryPhotoRequest): Promise<void> {
    if (this.closed || this.job) throw new Error(tr('진행 중인 사진 읽기를 마친 뒤 다시 선택해 주세요.'))
    const source = this.source(request), lifetime = storyMediaLife(source.expires)
    if (source.mediaType !== (request.presentation === 'video-poster' ? 'video' : 'image') || lifetime <= 0) throw new Error(tr('현재 만료되지 않은 사진 스토리를 선택해 주세요.'))
    this.clear()
    const media: Selection = { request: { ...request }, abort: new AbortController(), reader: new FirestoreReader(this.auth), token: randomUUID(), path: null, watched: false, bytes: null, mime: '', deadline: performance.now() + lifetime }
    this.selected = media; this.value = { ...request, status: 'loading', url: null, loaded: 0, total: null, message: tr('현재 스토리와 사진 권한을 확인하고 있습니다.') }
    this.timer = setTimeout(() => { if (this.selected === media) { this.clear(); this.publish() } }, lifetime)
    // #630: given up when nothing of it came for 30 s, not 45 s after it began.
    const idle = idleTimeout(mediaIdleMs, () => new Error('Story photo stopped coming'))
    const signal = AbortSignal.any([this.auth.signal, media.abort.signal, idle.signal])
    const task = this.shown(media, source) ? Promise.resolve() : this.download(media, signal, idle).catch(error => {
      recordStoryStep('photo-failed', error instanceof Error ? error.message : '')
      if (error instanceof MediaGone) this.options?.gone?.()
      if (this.selected !== media) return
      this.clear(); this.value = { ...request, status: 'error', url: null, loaded: 0, total: null, message: tr('사진의 현재 문서·권한·형식·크기를 확인하지 못했습니다. 스토리 목록을 다시 읽은 뒤 열어 주세요.') }
    }).finally(() => { idle.stop(); if (this.job === task) this.job = null; this.publish() })
    this.job = task; this.publish(); return task
  }
  private cacheKey(request: OwnStoryPhotoRequest, source: OwnStoryDetail): string {
    return storyMediaKey(this.uid, request.storyId, request.version, `photo:${request.presentation}:${source.privacy}`)
  }
  // Media::Stories::Controller preloads the stories around this one; one that is already here is shown
  // at once, without reading the story again or downloading it a second time.
  private shown(media: Selection, source: OwnStoryDetail): boolean {
    const held = this.options?.cache?.take(this.cacheKey(media.request, source))
    if (!held) return false
    media.bytes = held.bytes; media.mime = held.mime; media.watched = true; media.path = 'preloaded'
    held.audioBytes?.fill(0)
    this.value = { ...media.request, status: 'ready', url: `morse://app/${this.options?.prefix ?? '__own-story-photo'}/${media.token}`, loaded: held.bytes.length, total: held.bytes.length, message: '' }
    return true
  }
  private observe(media: Selection, signal: AbortSignal): Promise<string> {
    const source = this.source(media.request), path = `${documents}/users/${this.uid}/${ownStoryCollections[source.privacy]}/${source.id}`
    return new Promise((resolve, reject) => {
      let settled = false
      const finish = (error?: Error): void => {
        if (settled) { if (error && this.selected === media) { this.clear(); this.publish() } return }
        settled = true; signal.removeEventListener('abort', cancel)
        if (error) reject(error); else resolve(media.path!)
      }
      const cancel = (): void => finish(new Error('Story photo acquisition cancelled'))
      signal.addEventListener('abort', cancel, { once: true })
      media.reader.watch({ documents: { documents: [path] } }, media.abort.signal, {
        snapshot: rows => {
          if (this.selected !== media) return
          try {
            this.validate(media, false)
            const doc = rows.get(path)
            if (rows.size !== 1 || !doc || doc.name !== path) throw new Error('Story is absent')
            const current = ownStoryFromDocument(doc, this.uid, source.privacy)
            if (current.version !== media.request.version || current.mediaType !== (media.request.presentation === 'video-poster' ? 'video' : 'image') || storyEnded(current.expires)) throw new Error('Story changed or expired')
            const photoPath = ownStoryPhotoPath(doc, this.uid, media.request.presentation)
            if (media.path && media.path !== photoPath) throw new Error('Story photo source changed')
            media.path = photoPath; media.watched = true; finish()
          } catch { media.watched = false; finish(new Error('Current story cannot be confirmed')) }
        },
        // #1149: the line gone for a moment does not take the story off the screen.
        reconnecting: () => {},
        state: state => {
          if (this.selected !== media || state === 'ready') return
          media.watched = false
          if (state === 'error' || settled) finish(new Error('Story watch lost its current state'))
        }
      }, 1, 1024 * 1024, undefined, { shared: true })
      if (signal.aborted) cancel()
    })
  }
  private async download(media: Selection, signal: AbortSignal, idle: ReturnType<typeof idleTimeout>): Promise<void> {
    // Telegram downloads what the peer's stories answer already named (stories.getPeerStories), without
    // reading that story again; a feed copy carries the same address. Only this account's own story is read.
    const named = this.options ? this.options.address(media.request) : null
    if (this.options && !named) throw new Error('Story photo address missing')
    if (named) { media.path = named; media.watched = true }
    const path = named ?? await this.observe(media, signal)
    signal.throwIfAborted(); this.validate(media); idle.touch()
    // FileLoader::start() asks tryLoadLocal() first: a story this account already fetched is shown from
    // the account's own cache file, with no grant, no metadata read and no download. Telegram does the
    // same for every file it has, which is why a story it has seen opens at once.
    const files = mediaCacheFor(this.auth), stored = await files?.read(path, 8 * 1024 * 1024)
    if (stored) {
      try { signal.throwIfAborted(); this.validate(media); this.accept(media, stored); return }
      catch (error) { stored.fill(0); if (signal.aborted) throw error /* An unusable copy is fetched again. */ }
    }
    const downloaded = await downloadOwnStoryPhoto(this.auth, path, media.request.storyId, this.uid, signal, () => this.validate(media), 8 * 1024 * 1024, (loaded, total) => {
      idle.touch(); this.validate(media)
      if (this.value?.selectionId === media.request.selectionId) { this.value.loaded = loaded; this.value.total = total; this.publish() }
    })
    try {
      signal.throwIfAborted(); this.validate(media)
      this.accept(media, downloaded)
      files?.write(path, downloaded)
    } catch (error) { downloaded.fill(0); throw error }
  }
  private accept(media: Selection, bytes: Buffer): void {
    const info = backgroundImageInfo(bytes)
    if (info.width * info.height > 8 * 1024 * 1024) throw new Error('Story photo dimensions too large')
    media.mime = info.type; media.bytes = bytes
    this.options?.cache?.keep(this.cacheKey(media.request, this.source(media.request)), { bytes: Buffer.from(bytes), mime: info.type, audioBytes: null, audioMime: '' })
    this.value = { ...media.request, status: 'ready', url: `morse://app/${this.options?.prefix ?? '__own-story-photo'}/${media.token}`, loaded: bytes.length, total: bytes.length, message: '' }
  }
  response(token: string, request: Request): Response {
    const media = this.selected
    try {
      if (!media?.bytes || media.token !== token || this.value?.status !== 'ready') throw new Error('Unavailable story photo')
      return channelMediaResponse(media.bytes, media.mime, request, () => this.validate(media))
    } catch { return new Response(null, { status: 403 }) }
  }
  async close(): Promise<void> { this.closed = true; this.clear(); await this.job?.catch(() => {}) }
}
