import { pathIn } from '../media/storage-place'
import { randomUUID } from 'node:crypto'
import type { ChannelPostMediaRequest, ChannelPostMediaSnapshot } from '../../shared/channel-post-media'
import { backgroundImageInfo } from '../../shared/background-photo-bytes'
import type { ReadCredentials } from '../network/firestore-rpc'
import { downloadChannelPostMedia } from '../network/channel-post-media'
import { mediaType } from '../media/media-type'
import { channelMediaResponse } from '../media/channel-media-response'
import { objectKey, writeOnce } from '../media/shared-downloads'
import { RangedVideo } from '../media/ranged-video'
import type { AheadVideo } from '../media/videos-ahead'
import { grantedRange } from '../network/granted-range'
import { MediaGone } from '../network/granted-storage-read'
import { idleTimeout, maxReceivedMediaBytes, mediaIdleMs } from '../../shared/media-limits'
import { mediaCacheFor } from './media-cache'
import { tr } from '../../shared/i18n'

// ranged: B371 2판 — a post's video playing while it downloads; its bytes come from here.
interface Selection { request: ChannelPostMediaRequest; path: string; abort: AbortController; token: string; bytes: Buffer | null; mime: string; ranged: RangedVideo | null }
const channelVideoTypes = ['video/mp4', 'video/quicktime'] as const
// #163: the same reader and the same shared key as an opened post's video, for one fetched ahead.
export function channelVideoAhead(auth: ReadCredentials, path: string, postId: string): AheadVideo | null {
  return pathIn(path).startsWith('channel_videos/')
    ? { path, share: objectKey(path, postId), range: grantedRange(auth, path, { label: 'Channel media', custom: { postId }, contentTypes: channelVideoTypes }) } : null
}
export class ChannelPostMediaSession {
  private selected: Selection | null = null
  private value: ChannelPostMediaSnapshot | null = null
  private job: Promise<void> | null = null
  // Review 11-30 21:0x F2 (#140, contracts/channel-video-feed.md §3-5 · §3-9): the next video's first part being kept.
  private prefetching: { path: string; ranged: RangedVideo } | null = null
  constructor(private readonly auth: ReadCredentials, private readonly source: (request: ChannelPostMediaRequest) => string,
    private readonly changed: () => void, private readonly route: '__channel-post-media' | '__public-channel-post-media' | '__channel-home-media' = '__channel-post-media') {}
  get showing(): boolean { return this.selected !== null }
  get snapshot(): ChannelPostMediaSnapshot | null {
    if (this.selected) { try { this.validate(this.selected) } catch { return null } }
    return this.value ? { ...this.value } : null
  }
  private validate(media: Selection): void {
    this.auth.signal.throwIfAborted(); media.abort.signal.throwIfAborted()
    if (this.selected !== media || this.source(media.request) !== media.path) throw new Error('Channel media selection changed')
  }
  clear(): void {
    this.stopPrefetch()
    const media = this.selected; this.selected = null; media?.abort.abort(); media?.ranged?.close(); media?.bytes?.fill(0)
    if (media) { media.bytes = null; media.ranged = null }
    this.value = null
  }
  // §3-5 · §3-9: the viewer's next video, its first part (≈1 MiB, ranged-video partBytes) put in this account's cache as
  // a stream starts — tdesktop reads ahead the media after the one shown (media_view_overlay_widget.cpp:203), Telegram iOS
  // the start of the next stories (StoryChatContent.swift:1854-1859). One at a time; a new choice, a new selection or the
  // viewer closing stops it, and what came is kept (RangedVideo.close) for when that video is opened.
  prefetch(request: ChannelPostMediaRequest): void {
    if (request.presentation !== 'video') return
    let path: string
    try { path = this.source(request) } catch { return }
    if (!pathIn(path).startsWith('channel_videos/') || this.prefetching?.path === path || this.selected?.path === path) return
    this.stopPrefetch()
    const cache = mediaCacheFor(this.auth)
    if (!cache) return
    const entry: { path: string; ranged: RangedVideo } = { path, ranged: null as unknown as RangedVideo }
    entry.ranged = new RangedVideo(this.auth, path, grantedRange(this.auth, path, { label: 'Channel media', custom: { postId: request.postId }, contentTypes: channelVideoTypes }),
      cache, () => { this.auth.signal.throwIfAborted(); if (this.prefetching !== entry) throw new Error('Channel video prefetch moved') }, objectKey(path, request.postId))
    this.prefetching = entry
    void entry.ranged.start(total => total <= maxReceivedMediaBytes - 1).catch(() => {})
      .finally(() => { entry.ranged.close(); if (this.prefetching === entry) this.prefetching = null })
  }
  private stopPrefetch(): void { const entry = this.prefetching; this.prefetching = null; entry?.ranged.close() }
  prune(): void { if (this.selected) { try { this.validate(this.selected) } catch { this.clear() } } }
  dismiss(selectionId: string): void { if (this.value?.selectionId === selectionId) { this.clear(); this.changed() } }
  // SR14 #3: the account left the window, whose own close is refused now for an account no longer active.
  leaveWindow(): void { this.stopPrefetch(); if (this.value) this.dismiss(this.value.selectionId) }
  async load(request: ChannelPostMediaRequest): Promise<void> {
    // Review 11-21 21:4x #4: the post changed or went under the viewer — said in words, not the source's English.
    let path: string
    try { path = this.source(request) } catch { throw new Error(tr('게시물이 바뀌었습니다. 다시 열어 주세요.')) }
    this.clear()
    const media: Selection = { request: { ...request }, path, abort: new AbortController(), token: randomUUID(), bytes: null, mime: '', ranged: null }
    this.selected = media; this.value = { ...request, status: 'loading', url: null, message: '', loaded: 0, total: null }
    // Acquisition finishes inside the existing short-lived remote grant. Local
    // playback owns already downloaded authorized bytes and still checks the post.
    // #619 S13 = S19: what is shown stays until it is closed or the post changes. A minute after it was opened (ten for a video) it was
    // taken away under the viewer, which then turned its ring for good; tdesktop keeps it as long as it shows
    // (media_view_overlay_widget.cpp:3073-3097). Only the reading below has a time.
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
    if (video && pathIn(media.path).startsWith('channel_videos/')) {
      const ranged = new RangedVideo(this.auth, media.path, grantedRange(this.auth, media.path, { label: 'Channel media', custom: { postId: media.request.postId }, contentTypes: channelVideoTypes }),
        cache, () => this.validate(media), objectKey(media.path, media.request.postId))
      // #619 S14: the selection's from the start, so the next one chosen ends it at once; before, the next was refused until this one's
      // first part had come (tdesktop's viewer changes at once, media_view_overlay_widget.cpp:3027-3081).
      media.ranged = ranged
      let streams = false
      try { streams = await ranged.start(total => total <= maxBytes) === 'stream' } catch (error) { if (error instanceof MediaGone) { ranged.close(); throw error } }
      signal.throwIfAborted(); this.validate(media)
      if (streams) {
        media.mime = ranged.mime
        this.value = { ...media.request, status: 'ready', url: `morse://app/${this.route}/${media.token}`, message: '', loaded: ranged.total, total: ranged.total }
        return
      }
      ranged.close(); media.ranged = null
    }
    const downloaded = await downloadChannelPostMedia(this.auth, media.path, media.request.postId, signal, () => this.validate(media), maxBytes, (loaded, total) => {
      touch(); this.validate(media)
      if (this.value?.selectionId === media.request.selectionId) { this.value.loaded = loaded; this.value.total = total; this.changed() }
    })
    try {
      signal.throwIfAborted(); this.validate(media)
      this.accept(media, downloaded, video)
      writeOnce(cache, media.path, downloaded, 'channel')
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
