import { randomUUID } from 'node:crypto'
import type { ChannelPostMediaRequest, ChannelPostMediaSnapshot } from '../../shared/channel-post-media'
import { backgroundImageInfo } from '../../shared/background-photo-bytes'
import type { ReadCredentials } from '../network/firestore-rpc'
import { downloadChannelPostMedia } from '../network/channel-post-media'
import { mediaType } from '../media/media-type'
import { channelMediaResponse } from '../media/channel-media-response'
import { objectKey, writeOnce } from '../media/shared-downloads'
import { RangedVideo } from '../media/ranged-video'
import { grantedRange } from '../network/granted-range'
import { MediaGone } from '../network/granted-storage-read'
import { idleTimeout, maxReceivedMediaBytes, mediaIdleMs } from '../../shared/media-limits'
import { mediaCacheFor } from './media-cache'
import { tr } from '../../shared/i18n'

// ranged: B371 2판 — a post's video playing while it downloads; its bytes come from here.
interface Selection { request: ChannelPostMediaRequest; path: string; abort: AbortController; token: string; bytes: Buffer | null; mime: string; deadline: number; ranged: RangedVideo | null }
const channelVideoTypes = ['video/mp4', 'video/quicktime'] as const
export class ChannelPostMediaSession {
  private selected: Selection | null = null
  private value: ChannelPostMediaSnapshot | null = null
  private job: Promise<void> | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  constructor(private readonly auth: ReadCredentials, private readonly source: (request: ChannelPostMediaRequest) => string,
    private readonly changed: () => void, private readonly route: '__channel-post-media' | '__public-channel-post-media' = '__channel-post-media') {}
  get snapshot(): ChannelPostMediaSnapshot | null {
    if (this.selected) { try { this.validate(this.selected) } catch { return null } }
    return this.value ? { ...this.value } : null
  }
  private validate(media: Selection): void {
    this.auth.signal.throwIfAborted(); media.abort.signal.throwIfAborted()
    if (this.selected !== media || performance.now() >= media.deadline || this.source(media.request) !== media.path) throw new Error('Channel media selection changed')
  }
  clear(): void {
    const media = this.selected; this.selected = null; media?.abort.abort(); media?.ranged?.close(); media?.bytes?.fill(0)
    if (media) { media.bytes = null; media.ranged = null }
    if (this.timer) clearTimeout(this.timer)
    this.timer = null; this.value = null
  }
  prune(): void { if (this.selected) { try { this.validate(this.selected) } catch { this.clear() } } }
  dismiss(selectionId: string): void { if (this.value?.selectionId === selectionId) { this.clear(); this.changed() } }
  async load(request: ChannelPostMediaRequest): Promise<void> {
    if (this.job) throw new Error(tr('진행 중인 미디어 읽기를 마친 뒤 다시 선택해 주세요.'))
    // Review 11-21 21:4x #4: the post changed or went under the viewer — said in words, not the source's English.
    let path: string
    try { path = this.source(request) } catch { throw new Error(tr('게시물이 바뀌었습니다. 다시 열어 주세요.')) }
    const lifetime = request.presentation === 'video' ? 10 * 60000 : 60000
    this.clear()
    const media: Selection = { request: { ...request }, path, abort: new AbortController(), token: randomUUID(), bytes: null, mime: '', deadline: performance.now() + lifetime, ranged: null }
    this.selected = media; this.value = { ...request, status: 'loading', url: null, message: '', loaded: 0, total: null }
    this.timer = setTimeout(() => { if (this.selected === media) { this.clear(); this.changed() } }, lifetime)
    // Acquisition finishes inside the existing short-lived remote grant. Local
    // playback owns already downloaded authorized bytes and still checks the post.
    // B371 2판: a video read whole is given up when it stops moving (B308 mediaIdleMs), not after 45 s for the whole file;
    // a picture keeps its 45 s.
    const idle = request.presentation === 'video' ? idleTimeout(mediaIdleMs, () => new Error('Channel video stopped')) : null
    const signal = AbortSignal.any([this.auth.signal, media.abort.signal, idle ? idle.signal : AbortSignal.timeout(45000)])
    const task = this.download(media, signal, () => idle?.touch()).finally(() => idle?.stop()).catch(() => {
      if (this.selected !== media || media.abort.signal.aborted) return
      media.bytes?.fill(0); media.bytes = null
      this.value = { ...request, status: 'error', url: null, loaded: 0, total: null,
        message: tr('미디어를 읽지 못했습니다. 연결·접근 권한과 지원 형식·크기를 확인한 뒤 다시 열어 주세요.') }
    }).finally(() => { if (this.job === task) this.job = null; this.changed() })
    this.job = task; this.changed(); await task
  }
  private async download(media: Selection, signal: AbortSignal, touch: () => void = () => {}): Promise<void> {
    const video = media.request.presentation === 'video', maxBytes = video ? maxReceivedMediaBytes - 1 : 8 * 1024 * 1024
    // FileLoader::start() asks tryLoadLocal() first: media this account already fetched is shown from the account's
    // cache file, with no grant, no metadata read and no download. Opening the same post picture or video again is
    // then immediate, as it is in Telegram.
    const cache = mediaCacheFor(this.auth), stored = await cache?.read(media.path, maxBytes)
    if (stored) {
      try { signal.throwIfAborted(); this.validate(media) } catch (error) { stored.fill(0); throw error }
      try { this.accept(media, stored, video); return } catch { stored.fill(0) /* An unusable copy is fetched again. */ }
    }
    // B371 2판 (§7-6): a video not kept here plays while it downloads, through a grant renewed as it ages.
    if (video && media.path.startsWith('channel_videos/')) {
      const ranged = new RangedVideo(this.auth, media.path, grantedRange(this.auth, media.path, { label: 'Channel media', custom: { postId: media.request.postId }, contentTypes: channelVideoTypes }),
        cache, () => this.validate(media), objectKey(media.path, media.request.postId))
      let streams = false
      try { streams = await ranged.start() === 'stream' && ranged.total <= maxBytes } catch (error) { if (error instanceof MediaGone) { ranged.close(); throw error } }
      if (streams) {
        signal.throwIfAborted(); this.validate(media)
        media.ranged = ranged; media.mime = ranged.mime
        this.value = { ...media.request, status: 'ready', url: `morse://app/${this.route}/${media.token}`, message: '', loaded: ranged.total, total: ranged.total }
        return
      }
      ranged.close()
    }
    const downloaded = await downloadChannelPostMedia(this.auth, media.path, media.request.postId, signal, () => this.validate(media), maxBytes, (loaded, total) => {
      touch(); this.validate(media)
      if (this.value?.selectionId === media.request.selectionId) { this.value.loaded = loaded; this.value.total = total; this.changed() }
    })
    try {
      signal.throwIfAborted(); this.validate(media)
      this.accept(media, downloaded, video)
      writeOnce(cache, media.path, downloaded)
    } catch (error) { downloaded.fill(0); throw error }
  }
  // The same format and size checks whether the bytes were downloaded or read from the cache file.
  private accept(media: Selection, bytes: Buffer, video: boolean): void {
    if (video) {
      const type = mediaType(bytes)
      if (type.kind !== 'video') throw new Error('Unsupported channel video container')
      media.mime = type.contentType
    } else {
      const info = backgroundImageInfo(bytes)
      if (info.width * info.height > 8 * 1024 * 1024) throw new Error('Channel image dimensions too large')
      media.mime = info.type
    }
    media.bytes = bytes
    this.value = { ...media.request, status: 'ready', url: `morse://app/${this.route}/${media.token}`, message: '', loaded: bytes.length, total: bytes.length }
  }
  response(token: string, request: Request): Response {
    const media = this.selected
    try {
      if (media?.ranged && !media.bytes && media.token === token && this.value?.status === 'ready') { this.validate(media); return media.ranged.response(request) }
      if (!media?.bytes || media.token !== token || this.value?.status !== 'ready') throw new Error('Unavailable media')
      return channelMediaResponse(media.bytes, media.mime, request, () => this.validate(media))
    } catch { return new Response(null, { status: 403 }) }
  }
}
