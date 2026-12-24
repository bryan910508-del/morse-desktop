import { ownText } from '../../shared/own-words'
import { randomUUID } from 'node:crypto'
import { rangeResponse } from './range-response'
import { writeOnce } from './shared-downloads'
import { open, rename, stat, unlink } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { MediaReady, MediaRequest } from '../../shared/media'
import type { ReadCredentials } from '../network/firestore-rpc'
import { safeFileName, type MediaResource } from './media-document'
import { restoreFile } from './compression'
import { MediaFailure, storageRange } from './download-media'
import { downloadToEnd } from './download-to-end'
import { RangedVideo } from './ranged-video'
import { mediaCacheFor } from '../accounts/media-cache'
import { tr } from '../../shared/i18n'
import { maxReceivedMediaBytes } from '../../shared/media-limits'
import { markDownloaded } from '../platform/zone-mark'

interface OwnedMedia {
  chatId: string
  request: MediaRequest
  resource: MediaResource
  abort: AbortController
  token: string
  bytes: Buffer | null
  mime: string
  ready: MediaReady | null
  // B371: an ordinary video playing while it downloads; its bytes come from here until it is whole.
  ranged: RangedVideo | null
}

function format(bytes: Buffer, resource: MediaResource): { mime: string; presentation: MediaReady['presentation']; extension: string } {
  const kind = resource.summary.kind
  if (kind === 'file') {
    return { mime: 'application/octet-stream', presentation: 'file', extension: '' }
  }
  if (kind === 'image' || kind === 'sticker') {
    if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return { mime: 'image/png', presentation: 'image', extension: '.png' }
    if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return { mime: 'image/jpeg', presentation: 'image', extension: '.jpg' }
    if (['GIF87a', 'GIF89a'].includes(bytes.subarray(0, 6).toString('ascii'))) return { mime: 'image/gif', presentation: 'image', extension: '.gif' }
    if (bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP') return { mime: 'image/webp', presentation: 'image', extension: '.webp' }
  }
  if (['video', 'voice', 'sticker'].includes(kind) && bytes.length >= 16 && bytes.subarray(4, 8).toString('ascii') === 'ftyp') {
    const quicktime = bytes.subarray(8, 12).toString('ascii') === 'qt  '
    return kind === 'voice' ? { mime: 'audio/mp4', presentation: 'audio', extension: '.m4a' } :
      { mime: quicktime ? 'video/quicktime' : 'video/mp4', presentation: 'video', extension: quicktime ? '.mov' : '.mp4' }
  }
  throw new MediaFailure(tr('이 첨부 형식은 아직 Desktop에서 열 수 없습니다.'))
}

// A single explicit selection owns both the network request and its in-memory
// payload. No tokens, remote URLs or filesystem paths cross the preload bridge.
export class MediaSession {
  private selected: OwnedMedia | null = null
  private downloading: Promise<MediaReady> | null = null
  // #387: downloads given up for the next picture, until they have ended (close waits for them).
  private readonly leaving = new Set<Promise<unknown>>()
  // B416 B: a download the person asked for is on its way — what is fetched ahead waits (story-preloader.ts).
  get showing(): boolean { return this.selected !== null }
  get busy(): boolean { return this.downloading !== null }
  private saving = false
  // #509: where the last attachments of this session were saved, by the opening that saved them — for «폴더에서 보기» (tdesktop
  // OverlayWidget::showSaveMsgFile, media_view_overlay_widget.cpp:3140). In memory only; it is written nowhere and never leaves main.
  private readonly savedAs = new Map<string, string>()
  private writing: Promise<boolean> | null = null
  private closed = false

  constructor(private readonly credentials: ReadCredentials,
    private readonly resolve: (chatId: string, request: MediaRequest) => MediaResource | null,
    private readonly progress: (requestId: string, loaded: number, total: number | null) => void,
    // Backlog #80: a protected room's media is not saved (tdesktop hasCopyMediaRestriction, history_inner_widget.cpp:3917-3919).
    private readonly savable: (chatId: string) => boolean = () => true) {}

  private current(owner: OwnedMedia): boolean {
    if (this.closed || this.credentials.signal.aborted || owner.abort.signal.aborted || this.selected !== owner) return false
    const resource = this.resolve(owner.chatId, owner.request)
    return resource?.path !== null && resource?.path === owner.resource.path && Boolean(resource?.summary.available)
  }
  private requireCurrent(owner: OwnedMedia): void {
    if (!this.current(owner)) throw new MediaFailure(tr('첨부가 닫혔거나 메시지가 변경되었습니다. 최신 메시지에서 다시 선택해 주세요.'))
  }
  prune(): void { if (this.selected && !this.current(this.selected)) this.clear() }
  clear(requestId?: string): void {
    if (!this.selected || (requestId && this.selected.request.requestId !== requestId)) return
    const owner = this.selected
    this.selected = null; owner.abort.abort(); owner.ranged?.close(); owner.ranged = null; owner.bytes?.fill(0); owner.bytes = null; owner.ready = null
  }
  async close(): Promise<void> {
    this.closed = true; this.clear()
    await this.downloading?.catch(() => {})
    await Promise.all(this.leaving)
    await this.writing?.catch(() => {})
  }

  open(chatId: string, request: MediaRequest): Promise<MediaReady> {
    // The one before is given up, not waited for: each download belongs to its own owner, and one no longer selected neither shows
    // nor stores anything (current). tdesktop drops what it showed and shows the next (media_view_overlay_widget.cpp:7922-7948).
    this.clear()
    if (this.downloading) {
      const old = this.downloading.then(() => {}, () => {}); this.leaving.add(old); this.downloading = null
      void old.then(() => { this.leaving.delete(old) })
    }
    const resource = this.resolve(chatId, request)
    if (this.closed || !resource?.summary.available || !resource.path) throw new MediaFailure(tr('현재 메시지에서 열 수 있는 첨부를 확인하지 못했습니다.'))
    const owner: OwnedMedia = { chatId, request, resource, abort: new AbortController(), token: randomUUID(), bytes: null, mime: '', ready: null, ranged: null }
    this.selected = owner
    const task = this.download(owner).then(result => { this.requireCurrent(owner); return result }).catch(error => {
      const cancelled = owner.abort.signal.aborted || this.credentials.signal.aborted
      if (this.selected === owner) this.clear()
      throw error instanceof MediaFailure ? error : new MediaFailure(cancelled ? tr('다운로드가 취소되었습니다.') : tr('첨부를 불러오지 못했습니다. 연결을 확인한 뒤 다시 시도해 주세요.'))
    })
    this.downloading = task
    void task.finally(() => { if (this.downloading === task) this.downloading = null }).catch(() => {})
    return task
  }

  private async download(owner: OwnedMedia): Promise<MediaReady> {
    const signal = AbortSignal.any([owner.abort.signal, this.credentials.signal])
    // FileLoader::tryLoadLocal(): an attachment already fetched is opened from the account's cache file, with no
    // request at all. A one-time-view attachment is never kept, so it is read and written only over the network.
    const cache = owner.resource.summary.blind ? null : mediaCacheFor(this.credentials)
    const path = owner.resource.path ?? ''
    const stored = await cache?.read(path)
    let bytes: Buffer | null = null
    if (stored) {
      if (!this.current(owner)) { stored.fill(0); this.requireCurrent(owner) }
      // A kept copy that no longer reads as this attachment is fetched again.
      if (owner.resource.summary.kind === 'file') bytes = stored
      else { try { format(stored, owner.resource); bytes = stored } catch { stored.fill(0) } }
      if (bytes) this.progress(owner.request.requestId, bytes.length, bytes.length)
    }
    // B371 §7-3: an ordinary video whose first box is ftyp plays while it downloads; anything else is downloaded whole.
    // Release review 0.241.54 #1: only under the received-media cap, as a channel post's and a story's — over it, the whole
    // download refuses it as before (download-media.ts), not a stream that holds the whole object in memory once it is in.
    if (!bytes && owner.resource.streamable && cache) {
      const ranged = new RangedVideo(this.credentials, path, storageRange(this.credentials, path, undefined, owner.resource.shared), cache, () => this.requireCurrent(owner))
      let streams = false
      try { streams = await ranged.start(total => total < maxReceivedMediaBytes) === 'stream' } catch (error) { ranged.close(); if (!this.current(owner)) throw error }
      if (streams) {
        this.requireCurrent(owner)
        owner.ranged = ranged; owner.mime = ranged.mime
        this.progress(owner.request.requestId, ranged.total, ranged.total)
        owner.ready = { requestId: owner.request.requestId, presentation: 'video', url: `morse://app/__media/${owner.token}`,
          name: safeFileName(owner.resource.summary.name + (ranged.mime === 'video/quicktime' ? '.mov' : '.mp4')), size: ranged.total }
        return owner.ready
      }
      ranged.close()
    }
    if (!bytes) {
      // #619 S22 · #630: a line that drops for a moment is not an error to press again on, nor is a slow one.
      bytes = await downloadToEnd(this.credentials, owner.resource, signal, () => this.requireCurrent(owner),
        (loaded, total) => this.progress(owner.request.requestId, loaded, total))
      if (this.current(owner)) writeOnce(cache, path, bytes)
    }
    if (!this.current(owner)) { bytes.fill(0); this.requireCurrent(owner) }
    owner.bytes = bytes
    this.requireCurrent(owner)
    if (owner.resource.summary.kind === 'file') {
      let restored: Buffer
      try { restored = await restoreFile(bytes, signal) } catch (error) { throw new MediaFailure(ownText(error) ?? tr('압축 파일을 복원하지 못했습니다.')) }
      if (!this.current(owner)) { restored.fill(0); this.requireCurrent(owner) }
      if (restored !== bytes) { bytes.fill(0); bytes = restored; owner.bytes = bytes }
    }
    const type = format(bytes, owner.resource)
    this.requireCurrent(owner)
    owner.mime = type.mime
    owner.ready = { requestId: owner.request.requestId, presentation: type.presentation,
      url: type.presentation === 'file' ? null : `morse://app/__media/${owner.token}`,
      name: safeFileName(owner.resource.summary.name + type.extension), size: bytes.length }
    return owner.ready
  }

  response(token: string, request: Request): Response {
    this.prune()
    const owner = this.selected
    if ((!owner?.bytes && !owner?.ranged) || !owner.ready || owner.token !== token || !['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 403 })
    return owner.bytes ? rangeResponse(owner.bytes, owner.mime, request) : owner.ranged!.response(request)
  }

  async save(requestId: string, choose: (name: string) => Promise<string | null>): Promise<boolean> {
    if (this.saving) throw new MediaFailure(tr('저장 위치를 선택 중입니다.'))
    const owner = this.selected
    if (!owner?.ready || (!owner.bytes && !owner.ranged) || owner.request.requestId !== requestId) throw new MediaFailure(tr('첨부를 먼저 열어 주세요.'))
    if (!this.savable(owner.chatId)) throw new MediaFailure(tr('이 대화의 미디어는 저장할 수 없습니다.'))
    this.requireCurrent(owner); this.saving = true
    try {
      // B371: a video still playing from its parts is completed first (the rest is fetched, checked and kept whole).
      if (!owner.bytes) owner.bytes = await owner.ranged!.finish()
      const destination = await choose(owner.ready.name)
      if (!destination) return false
      this.requireCurrent(owner)
      const task = this.write(owner, destination)
      this.writing = task
      try {
        const saved = await task
        this.savedAs.delete(requestId); this.savedAs.set(requestId, destination)
        for (const oldest of this.savedAs.keys()) { if (this.savedAs.size <= 50) break; this.savedAs.delete(oldest) }
        return saved
      } finally { if (this.writing === task) this.writing = null }
    } catch (error) {
      throw error instanceof MediaFailure ? error : new MediaFailure(tr('파일을 저장하지 못했습니다. 저장 위치와 여유 공간을 확인해 주세요.'))
    } finally { this.saving = false }
  }

  async savedFile(requestId: string): Promise<string> {
    const path = this.savedAs.get(requestId)
    if (path) { try { if ((await stat(path)).isFile()) return path } catch { /* Said below. */ } }
    throw new MediaFailure(tr('저장한 파일을 찾을 수 없습니다. 옮겼거나 지웠을 수 있습니다.'))
  }

  private async write(owner: OwnedMedia, destination: string): Promise<boolean> {
    let temporary: string | null = null
    try {
      temporary = join(dirname(destination), `.morse-save-${randomUUID()}.part`)
      const file = await open(temporary, 'wx', 0o600)
      try {
        this.requireCurrent(owner)
        await file.writeFile(owner.bytes!, { signal: owner.abort.signal }); await file.sync()
      } finally { await file.close() }
      this.requireCurrent(owner)
      await rename(temporary, destination)
      temporary = null
      // B377: a saved attachment is a file from the Internet to Windows (zone-mark.ts).
      await markDownloaded(destination)
      return true
    } finally {
      if (temporary) await unlink(temporary).catch(() => {})
    }
  }
}
