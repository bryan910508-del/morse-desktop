import { pathIn } from '../media/storage-place'
import { ownStoryAudioPath } from '../media/own-story-audio-document'
import { downloadOwnStoryAudio } from '../network/own-story-audio'
import { randomUUID } from 'node:crypto'
import type { OwnStoryDetail } from '../../shared/own-stories'
import type { OwnStoryVideoRequest, OwnStoryVideoSnapshot } from '../../shared/own-story-video'
import { mediaType } from '../media/media-type'
import { FirestoreReader, type ReadCredentials } from '../network/firestore-rpc'
import { documents } from '../network/firestore-values'
import { ownStoryCollections, ownStoryFromDocument } from '../network/own-story-document'
import { ownStoryVideoPath } from '../media/own-story-video-document'
import { downloadOwnStoryVideo, storyVideoKey, storyVideoTypes } from '../network/own-story-video'
import { grantedRange } from '../network/granted-range'
import { RangedVideo } from '../media/ranged-video'
import { downloading } from '../media/shared-downloads'
import { channelMediaResponse } from '../media/channel-media-response'
import { storyMediaKey, type StoryMediaCache } from './story-media-cache'
import { mediaCacheFor } from './media-cache'
import { recordStoryStep } from '../platform/story-diagnostics'
import { MediaGone } from '../network/granted-storage-read'
import { tr } from '../../shared/i18n'
import { idleTimeout, mediaIdleMs } from '../../shared/media-limits'
import { storyEnded, storyMediaLife } from '../network/story-clock'
// B408 S2: someone else's video and its sound come only from the addresses its feed copy names.
// `gone`: the server says the video is not there (B423) — the story was deleted. Its sound alone missing is not that.
// whole: the preloader's viewer — it fetches the video whole for the memory cache, as before B371.
export interface PeerStoryVideoOptions { prefix: '__peer-story-video'; cache?: StoryMediaCache; address(request: OwnStoryVideoRequest): { path: string | null; audioPath: string | null }; gone?(): void; whole?: boolean }
interface Selection { audioPath: string | null; audioBytes: Buffer | null; audioMime: string; request: OwnStoryVideoRequest; abort: AbortController; reader: FirestoreReader; token: string; path: string | null; watched: boolean; bytes: Buffer | null; mime: string; deadline: number
  // B371 2판: a story video playing while it downloads; its bytes come from here.
  ranged: RangedVideo | null }
export class OwnStoryVideo {
  private selected: Selection | null = null
  private value: OwnStoryVideoSnapshot | null = null
  private job: Promise<void> | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private closed = false
  constructor(private readonly uid: string, private readonly auth: ReadCredentials, private readonly source: (request: OwnStoryVideoRequest) => OwnStoryDetail, private readonly changed: () => void, private readonly options?: PeerStoryVideoOptions) {}
  private publish(): void { if (!this.closed) this.changed() }
  private validate(media: Selection, documentRequired = true): void {
    this.auth.signal.throwIfAborted(); media.abort.signal.throwIfAborted()
    if (this.closed || this.selected !== media || performance.now() >= media.deadline || (documentRequired && (!media.watched || !media.path || (media.request.mode === 'with-audio' && !media.audioPath)))) throw new Error('Story video lifetime changed')
    this.source(media.request)
  }
  get snapshot(): OwnStoryVideoSnapshot | null {
    try { if (this.value) this.source(this.value); if (this.selected) this.validate(this.selected, this.value?.status === 'ready') }
    catch { return null }
    return this.value ? { ...this.value } : null
  }
  clear(): void {
    const media = this.selected; this.selected = null
    media?.abort.abort(); media?.reader.close(); media?.ranged?.close(); media?.bytes?.fill(0); media?.audioBytes?.fill(0)
    if (media) media.ranged = null
    if (media) { media.audioBytes = null; media.audioPath = null; media.audioMime = ''; media.bytes = null; media.path = null; media.watched = false }
    if (this.timer) clearTimeout(this.timer); this.timer = null; this.value = null
  }
  prune(): void { try { if (this.value) this.source(this.value); if (this.selected) this.validate(this.selected, this.value?.status === 'ready') } catch { this.clear() } }
  dismiss(selectionId: string): void { if (this.value?.selectionId === selectionId) { this.clear(); this.publish() } }
  load(request: OwnStoryVideoRequest): Promise<void> {
    if (this.closed || this.job) throw new Error(tr('진행 중인 영상 읽기를 마친 뒤 다시 선택해 주세요.'))
    const source = this.source(request), lifetime = storyMediaLife(source.expires)
    if (source.mediaType !== 'video' || source.audio !== (request.mode === 'with-audio' ? 'attached' : 'none') || lifetime <= 0) throw new Error(tr('현재 만료되지 않은 영상 스토리를 선택해 주세요.'))
    this.clear()
    const media: Selection = { audioPath: null, audioBytes: null, audioMime: '', request: { ...request }, abort: new AbortController(), reader: new FirestoreReader(this.auth), token: randomUUID(), path: null, watched: false, bytes: null, mime: '', deadline: performance.now() + lifetime, ranged: null }
    this.selected = media; this.value = { ...request, status: 'loading', audioUrl: null, url: null, loaded: 0, total: null, message: tr('현재 스토리와 영상 권한을 확인하고 있습니다.') }
    this.timer = setTimeout(() => { if (this.selected === media) { this.clear(); this.publish() } }, lifetime)
    // #630: given up when nothing of it came for 30 s, not 45 s after it began (a large one on a slow line never opened).
    const idle = idleTimeout(mediaIdleMs, () => new Error('Story video stopped coming'))
    const signal = AbortSignal.any([this.auth.signal, media.abort.signal, idle.signal])
    const task = this.shown(media, source) ? Promise.resolve() : this.download(media, signal, idle).catch(error => {
      recordStoryStep('video-failed', error instanceof Error ? error.message : '')
      if (error instanceof MediaGone) this.options?.gone?.()
      if (this.selected !== media) return
      this.clear(); this.value = { ...request, status: 'error', audioUrl: null, url: null, loaded: 0, total: null, message: tr('영상의 현재 문서·권한·형식·크기를 확인하지 못했습니다. 스토리 목록을 다시 읽은 뒤 열어 주세요.') }
    }).finally(() => { idle.stop(); if (this.job === task) this.job = null; this.publish() })
    this.job = task; this.publish(); return task
  }
  private cacheKey(request: OwnStoryVideoRequest, source: OwnStoryDetail): string {
    return storyMediaKey(this.uid, request.storyId, request.version, `video:${request.mode}:${source.privacy}`)
  }
  // Media::Stories::Controller preloads the stories around this one; one that is already here plays at
  // once, without reading the story again or downloading it a second time.
  private shown(media: Selection, source: OwnStoryDetail): boolean {
    const held = this.options?.cache?.take(this.cacheKey(media.request, source))
    if (!held) return false
    if ((media.request.mode === 'with-audio') !== Boolean(held.audioBytes)) { held.bytes.fill(0); held.audioBytes?.fill(0); return false }
    media.bytes = held.bytes; media.mime = held.mime; media.audioBytes = held.audioBytes; media.audioMime = held.audioMime
    media.watched = true; media.path = 'preloaded'; media.audioPath = held.audioBytes ? 'preloaded' : null
    const total = held.bytes.length + (held.audioBytes?.length ?? 0)
    this.value = { ...media.request, status: 'ready', url: `morse://app/${this.options?.prefix ?? '__own-story-video'}/${media.token}`,
      audioUrl: held.audioBytes ? `morse://app/${this.options?.prefix ?? '__own-story-video'}-audio/${media.token}` : null, loaded: total, total, message: '' }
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
      const cancel = (): void => finish(new Error('Story video acquisition cancelled'))
      signal.addEventListener('abort', cancel, { once: true })
      media.reader.watch({ documents: { documents: [path] } }, media.abort.signal, {
        snapshot: rows => {
          if (this.selected !== media) return
          try {
            this.validate(media, false)
            const doc = rows.get(path)
            if (rows.size !== 1 || !doc || doc.name !== path) throw new Error('Story is absent')
            const current = ownStoryFromDocument(doc, this.uid, source.privacy)
            if (current.version !== media.request.version || current.mediaType !== 'video' || current.audio !== (media.request.mode === 'with-audio' ? 'attached' : 'none') || storyEnded(current.expires)) throw new Error('Story changed or expired')
            const videoPath = ownStoryVideoPath(doc, this.uid), audioPath = media.request.mode === 'with-audio' ? ownStoryAudioPath(doc, this.uid) : null
            if (audioPath === videoPath || (media.path && media.path !== videoPath) || (media.audioPath && media.audioPath !== audioPath)) throw new Error('Story media sources changed')
            media.path = videoPath; media.audioPath = audioPath; media.watched = true; finish()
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
    // The feed copy already named where this video and its sound live, as stories.getPeerStories does for
    // Telegram; only this account's own story is read again.
    const named = this.options?.address(media.request)
    const paired = media.request.mode === 'with-audio'
    const ready = named?.path && (!paired || named.audioPath) && named.path !== named.audioPath
    if (this.options && !ready) throw new Error('Story video address missing')
    if (ready) { media.path = named!.path; media.audioPath = paired ? named!.audioPath : null; media.watched = true }
    const path = ready ? media.path! : await this.observe(media, signal)
    signal.throwIfAborted(); this.validate(media); idle.touch()
    const abort = new AbortController(), bounded = AbortSignal.any([signal, abort.signal])
    const progress = { videoLoaded: 0, videoTotal: null as number | null, audioLoaded: 0, audioTotal: paired ? null as number | null : 0 }
    const update = (kind: 'video' | 'audio', loaded: number, total: number): void => {
      idle.touch(); this.validate(media)
      if (kind === 'video') { progress.videoLoaded = loaded; progress.videoTotal = total } else { progress.audioLoaded = loaded; progress.audioTotal = total }
      if (this.value?.selectionId === media.request.selectionId) {
        this.value.loaded = progress.videoLoaded + progress.audioLoaded
        this.value.total = progress.videoTotal === null || progress.audioTotal === null ? null : progress.videoTotal + progress.audioTotal
        this.publish()
      }
    }
    // FileLoader::start() asks tryLoadLocal() first: a video this account already fetched is played from
    // the account's own cache file, with no grant, no metadata read and no download.
    const files = mediaCacheFor(this.auth), stored = await files?.read(path, 50 * 1024 * 1024 - 1)
    signal.throwIfAborted(); this.validate(media)
    // B371 2판 (§7-6): not kept here, not preloaded whole at this moment, and not the preloader itself — the video plays
    // while it downloads, through a grant renewed as it ages; the sound (if any) is still read whole beside it.
    let ranged: RangedVideo | null = null
    if (!stored && !this.options?.whole && pathIn(path).startsWith(`stories/user/${this.uid}/`) && !downloading(this.auth, storyVideoKey(path, media.request.storyId))) {
      const candidate = new RangedVideo(this.auth, path, grantedRange(this.auth, path, { label: 'Story video', custom: { storyId: media.request.storyId, ownerUid: this.uid }, contentTypes: storyVideoTypes }),
        files, () => this.validate(media), storyVideoKey(path, media.request.storyId))
      // Its parts have 30 s of their own (granted-range.ts).
      idle.stop()
      try { if (await candidate.start(total => total < 50 * 1024 * 1024) === 'stream') ranged = candidate }
      catch (error) { candidate.close(); if (error instanceof MediaGone) throw error }
      if (ranged !== candidate) candidate.close()
      idle.touch()
      signal.throwIfAborted(); this.validate(media)
    }
    const [video, audio] = await Promise.allSettled([
      ranged ? Promise.resolve(Buffer.alloc(0)) : stored ? Promise.resolve(stored) : downloadOwnStoryVideo(this.auth, path, media.request.storyId, this.uid, bounded, () => this.validate(media), 50 * 1024 * 1024 - 1, (loaded, total) => update('video', loaded, total)).then(bytes => { files?.write(path, bytes); return bytes }).catch(error => { abort.abort(); throw error }),
      paired ? downloadOwnStoryAudio(this.auth, media.audioPath!, media.request.storyId, this.uid, bounded, () => this.validate(media), 15 * 1024 * 1024 - 1, (loaded, total) => update('audio', loaded, total)).catch(error => { abort.abort(); throw error }) : Promise.resolve(null)
    ] as const)
    if (video.status === 'rejected' || audio.status === 'rejected') {
      ranged?.close()
      if (video.status === 'fulfilled') video.value.fill(0)
      if (audio.status === 'fulfilled') audio.value?.bytes.fill(0)
      if (video.status === 'rejected' && video.reason instanceof MediaGone) throw video.reason
      throw new Error('Story media preparation incomplete')
    }
    const downloaded = video.value, soundtrack = audio.value
    if (ranged) {
      try {
        signal.throwIfAborted(); this.validate(media)
        if (paired && !soundtrack) throw new Error('Unsupported story media')
        media.ranged = ranged; media.mime = ranged.mime; media.audioBytes = soundtrack?.bytes ?? null; media.audioMime = soundtrack?.mime ?? ''
        const total = ranged.total + (soundtrack?.bytes.length ?? 0)
        this.value = { ...media.request, status: 'ready', url: `morse://app/${this.options?.prefix ?? '__own-story-video'}/${media.token}`, audioUrl: soundtrack ? `morse://app/${this.options?.prefix ?? '__own-story-video'}-audio/${media.token}` : null, loaded: total, total, message: '' }
        return
      } catch (error) { ranged.close(); media.ranged = null; soundtrack?.bytes.fill(0); throw error }
    }
    try {
      signal.throwIfAborted(); this.validate(media)
      const type = mediaType(downloaded)
      if (type.kind !== 'video' || (paired && !soundtrack)) throw new Error('Unsupported story media')
      media.mime = type.contentType; media.bytes = downloaded; media.audioBytes = soundtrack?.bytes ?? null; media.audioMime = soundtrack?.mime ?? ''
      this.options?.cache?.keep(this.cacheKey(media.request, this.source(media.request)), { bytes: Buffer.from(downloaded), mime: type.contentType, audioBytes: soundtrack ? Buffer.from(soundtrack.bytes) : null, audioMime: soundtrack?.mime ?? '' })
      const total = downloaded.length + (soundtrack?.bytes.length ?? 0)
      this.value = { ...media.request, status: 'ready', url: `morse://app/${this.options?.prefix ?? '__own-story-video'}/${media.token}`, audioUrl: soundtrack ? `morse://app/${this.options?.prefix ?? '__own-story-video'}-audio/${media.token}` : null, loaded: total, total, message: '' }
    } catch (error) { downloaded.fill(0); soundtrack?.bytes.fill(0); throw error }
  }
  response(token: string, request: Request, audio = false): Response {
    const media = this.selected
    try {
      if (!audio && media?.ranged && !media.bytes && media.token === token && this.value?.status === 'ready') { this.validate(media); return media.ranged.response(request) }
      const bytes = audio ? media?.audioBytes : media?.bytes
      if (!media || !bytes || media.token !== token || this.value?.status !== 'ready' || (audio && media.request.mode !== 'with-audio')) throw new Error('Unavailable story media')
      return channelMediaResponse(bytes, audio ? media.audioMime : media.mime, request, () => this.validate(media))
    } catch { return new Response(null, { status: 403 }) }
  }
  async close(): Promise<void> { this.closed = true; this.clear(); await this.job?.catch(() => {}) }
}
