import { lineFailure, PreviewInterrupted } from './preview-interrupted'
import { nativeImage } from 'electron'
import { randomUUID } from 'node:crypto'
import type { MediaRequest } from '../../shared/media'
import type { ReadCredentials } from '../network/firestore-rpc'
import { downloadMedia, MediaFailure, MediaTooLarge } from './download-media'
import { writeOnce } from './shared-downloads'
import { MediaGone } from '../network/granted-storage-read'
import { photoSizeEdges, photoSizeMissMs, photoSizePath, photoSizesFrom, pickPhotoSize, type PhotoSizeName } from '../../shared/photo-sizes'
import { recordPhotoStep } from '../platform/photo-diagnostics'
import type { MediaResource } from './media-document'
import type { MediaCache } from '../accounts/media-cache'

// Telegram shows a received photo inside the bubble without being asked for it (Settings >
// Advanced > Automatic media download). B364: when the server has made smaller copies of a photo
// (photo-sizes.ts), the smallest that covers the cell is fetched; otherwise, and for an older
// photo, the picture itself. It is held for the messages on screen, and served over
// morse://app/__photo-preview. Unlike MediaSession, which owns one explicit selection at a time,
// several previews live here at once; a picture too large for a preview stays a press away.
//
// Telegram draws the stripped placeholder that travels inside a message, and when a message has
// none it asks the server for the small size whatever the automatic download preference says
// (history_view_photo.cpp, Photo::dataMediaCreated: wanted(PhotoSize::Small) guarded only by an
// empty inlineThumbnailBytes). That costs about ten kilobytes there. Morse has no small size, so the
// only way to make a placeholder is to fetch the whole picture — which is the very thing the
// automatic download limit exists to hold back, and doing it anyway spent a person's data on photos
// they had asked not to receive. (B364's copies are found by name, only for a photo the server
// has sized, and a placeholder is never the reason to fetch one.) So nothing is fetched for a
// placeholder: what is kept here comes
// from a picture that was fetched to be shown, and outlives it once the previews are evicted.
//
// The size of one picture and the size of the whole cache are separate limits in Telegram, and only
// the second one is about memory: Storage::Cache::Settings keeps `maxDataSize = kDataSizeLimit - 1`
// (an entry's length is three bytes, so 16 MiB) for a single entry and `totalSizeLimit` for
// everything together. A count of pictures was standing in for the second limit here, and the first
// one was 4 MB - under the size of an ordinary phone photograph, so such a photo was refused, no
// placeholder was kept either, and the bubble showed an icon where the picture should be.
const maxPreviewBytes = 16 * 1024 * 1024 - 1, previewBudget = 96 * 1024 * 1024, maxPreviews = 24, maxThumbs = 300, maxThumbChars = 8000

interface Preview { token: string; bytes: Buffer; mime: string }
// B364: app_config/photo_sizes.since, read once for the account (session.ts); null when it could not be read.
// How long a photo waits for the setting that says which photos have server copies.
export const sinceWaitMs = 3000
export interface PhotoSizing { since(): Promise<number | null>; now?(): number }
function imageMime(bytes: Buffer): string | null {
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png'
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'image/jpeg'
  if (['GIF87a', 'GIF89a'].includes(bytes.subarray(0, 6).toString('ascii'))) return 'image/gif'
  if (bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp'
  return null
}

// A sticker may also be an MP4 (iOS MorseStickerLibrary kinds png · gif · mp4).
function previewMime(bytes: Buffer, sticker: boolean): string | null {
  const image = imageMime(bytes)
  if (image || !sticker) return image
  return bytes.length >= 12 && bytes.subarray(4, 8).toString('ascii') === 'ftyp' ? 'video/mp4' : null
}
export class PhotoPreviews {
  private readonly ready = new Map<string, Preview>()
  private readonly thumbs = new Map<string, string>()
  private readonly loading = new Map<string, Promise<string | null>>()
  private held = 0
  private closed = false
  // B364 §4-5 6: a server copy that answered «none», by its object name, until when — memory only.
  private readonly missing = new Map<string, number>()
  private readonly stops = new Map<string, AbortController>()

  // B359: `cache` is the account's encrypted disk cache (MediaCache — the one opened media, files and channel pictures
  // use). This class keeps only the pictures on screen; the disk keeps what was fetched, so a restart, a lock, a
  // reconnection or a long scroll draws it again without asking the server.
  constructor(private readonly credentials: ReadCredentials,
    private readonly resolve: (chatId: string, request: MediaRequest) => MediaResource | null,
    private readonly cache: Pick<MediaCache, 'read' | 'write'> | null = null,
    private readonly sizing: PhotoSizing | null = null,
    private readonly versionNow: ((chatId: string, messageId: string) => string | null) | null = null) {}
  private now(): number { return this.sizing?.now?.() ?? Date.now() }
  // #619 S3: the message still shows this object. A reaction or an edit moves its version and not its picture, so what is on its
  // way goes on (tdesktop restarts a loader only for a new location, data_cloud_file.cpp:202-230).
  private shows(chatId: string, request: MediaRequest, path: string): boolean {
    if (this.closed) return false
    if (this.resolve(chatId, request)?.path === path) return true
    const version = this.versionNow?.(chatId, request.messageId)
    return Boolean(version && version !== request.version) && this.resolve(chatId, { ...request, version: version! })?.path === path
  }

  private static key(chatId: string, request: MediaRequest): string {
    return JSON.stringify([chatId, request.messageId, request.version, request.index])
  }
  // A server copy is held under its own key; the original keeps the plain one (stickers and the rest unchanged).
  private static sized(key: string, size: PhotoSizeName | null): string { return size ? `${key}#${size}` : key }

  // B364 §4-5: which copy this request draws (null: the original).
  private async choose(chatId: string, request: MediaRequest, need = request.fit): Promise<PhotoSizeName | null> {
    const resource = this.resolve(chatId, request)
    if (!this.sizing || !need || !resource?.path || !resource.photo || resource.summary.kind !== 'image') return null
    const size = pickPhotoSize({ path: resource.path, need, grid: request.grid === true, bubble: true, longEdge: resource.photo.longEdge,
      createdAt: resource.photo.createdAt, since: await this.sinceSoon(), now: this.now() })
    const copy = size ? photoSizePath(resource.path, size) : null
    const until = copy ? this.missing.get(copy) : undefined
    if (until !== undefined && until > this.now()) return null
    if (until !== undefined) this.missing.delete(copy!)
    return size
  }

  // A line that stands still does not keep what this device holds waiting for the setting.
  private async sinceSoon(): Promise<number | null> {
    let timer: ReturnType<typeof setTimeout> | undefined
    try { return await Promise.race([this.sizing!.since(), new Promise<null>(done => { timer = setTimeout(() => done(null), sinceWaitMs) })]) } finally { clearTimeout(timer) }
  }

  // Reading stays free of side effects: a publish may pass through here.
  url(chatId: string, request: MediaRequest): string | null {
    const key = PhotoPreviews.key(chatId, request)
    const preview = this.closed ? undefined : photoSizesFrom('m').map(size => this.ready.get(PhotoPreviews.sized(key, size))).find(Boolean)
    return preview ? `morse://app/__photo-preview/${preview.token}` : null
  }
  thumb(chatId: string, request: MediaRequest): string | null {
    return (this.closed ? undefined : this.thumbs.get(PhotoPreviews.key(chatId, request))) ?? null
  }

  // One picture for one message of the open room. The caller decides whether to ask at all, which
  // is where the preference lives; a refusal here is silent, and the message keeps its tile.
  // `limit` is what the person's automatic download setting allows for this room (Data::AutoDownload's
  // bytes limit for the peer's source); a picture they asked for themselves comes with none and is
  // held only by what a preview can keep.
  async load(chatId: string, request: MediaRequest, limit = maxPreviewBytes): Promise<string | null> {
    // A limit of zero is off (SetDisabledForSource): nothing is asked of the server — but what this device keeps is
    // still shown (B359, tdesktop PhotoMedia::automaticLoad LoadFromLocalOnly, data_photo_media.cpp:173-186).
    if (this.closed) return null
    const key = PhotoPreviews.key(chatId, request)
    const size = await this.choose(chatId, request)
    if (this.closed) return null
    // §4-5 7: a larger copy of this photo already held here stands in for the one chosen.
    for (const option of photoSizesFrom(size)) {
      const preview = this.ready.get(PhotoPreviews.sized(key, option))
      if (preview) return `morse://app/__photo-preview/${preview.token}`
    }
    const sizedKey = PhotoPreviews.sized(key, size)
    const running = this.loading.get(sizedKey)
    if (running) return running
    // B558: the bubble's cancel stops this load (tdesktop _cancell while loading, history_view_photo.cpp:766-777).
    const stop = new AbortController()
    this.stops.set(sizedKey, stop)
    const task = this.download(key, chatId, request, limit, size, stop.signal).finally(() => {
      if (this.loading.get(sizedKey) === task) this.loading.delete(sizedKey)
      if (this.stops.get(sizedKey) === stop) this.stops.delete(sizedKey)
    })
    this.loading.set(sizedKey, task)
    return task
  }

  // A placeholder is kept, never the picture it came from: 32px of it, as a JPEG, base64 for the
  // bubble. A picture this reader cannot shrink simply keeps its tile.
  private remember(key: string, bytes: Buffer): string | null {
    if (this.closed || this.thumbs.has(key)) return this.thumbs.get(key) ?? null
    let thumb: string
    try { thumb = nativeImage.createFromBuffer(bytes).resize({ width: 32, quality: 'good' }).toJPEG(50).toString('base64') }
    catch { recordPhotoStep('thumb-failed', 'resize'); return null }
    if (!thumb || thumb.length > maxThumbChars) {
      recordPhotoStep('thumb-unusable', thumb ? `chars-${thumb.length}` : 'empty')
      return null
    }
    while (this.thumbs.size >= maxThumbs) {
      const oldest = this.thumbs.keys().next()
      if (oldest.done) break
      this.thumbs.delete(oldest.value)
    }
    this.thumbs.set(key, thumb)
    recordPhotoStep('thumb-ready', `chars-${thumb.length}`)
    return thumb
  }
  // B252: a sticker bubble's picture, held here beside the photos' — every bubble of a room at once, each under its own
  // message (tdesktop gives each Sticker view its own media view: history_view_sticker.cpp:566-575, loaded by
  // checkStickerLarge :190). It came through the attachment viewer's single slot before (MediaSession), which refuses
  // a second open while one downloads, so only the first sticker of a room was drawn. An MP4 one plays as video.
  async loadSticker(chatId: string, request: MediaRequest): Promise<{ url: string; video: boolean } | null> {
    const url = await this.load(chatId, request)
    const preview = url ? this.ready.get(PhotoPreviews.key(chatId, request)) : undefined
    return url && preview ? { url, video: preview.mime === 'video/mp4' } : null
  }
  private async download(key: string, chatId: string, request: MediaRequest, limit: number, size: PhotoSizeName | null, stop: AbortSignal): Promise<string | null> {
    const resource = this.resolve(chatId, request), sticker = resource?.summary.kind === 'sticker'
    const fetched = await this.fetch(chatId, request, limit, size, AbortSignal.any([this.credentials.signal, stop]))
    if (!fetched) return null
    // Held under the copy it is (a larger one, or the original after a missing copy), so a later ask finds it.
    const { bytes } = fetched, sizedKey = PhotoPreviews.sized(key, fetched.size)
    // Keeping the placeholder as well means turning automatic download off later still shows this
    // photo, and costs nothing: the picture is already here. A sticker keeps none (it is drawn whole or not at all).
    if (!sticker) this.remember(key, bytes)
    const mime = previewMime(bytes, sticker)
    if (this.closed || !mime) { bytes.fill(0); return null }
    recordPhotoStep('preview-ready', `${mime} ${bytes.length}`)
    // A picture already held under this key leaves first, so the budget counts it once.
    this.forget(sizedKey)
    // The oldest preview leaves once the pictures held here pass the budget, or once there are more
    // of them than the window keeps.
    while (this.ready.size >= maxPreviews || (this.ready.size && this.held + bytes.length > previewBudget)) {
      const oldest = this.ready.keys().next()
      if (oldest.done) break
      this.forget(oldest.value)
    }
    this.held += bytes.length
    const preview: Preview = { token: randomUUID(), bytes, mime }
    this.ready.set(sizedKey, preview)
    return `morse://app/__photo-preview/${preview.token}`
  }
  private async fetch(chatId: string, request: MediaRequest, limit: number, size: PhotoSizeName | null, signal: AbortSignal):
    Promise<{ bytes: Buffer; size: PhotoSizeName | null } | null> {
    const resource = this.resolve(chatId, request)
    if (!resource?.path || !resource.summary.available || resource.summary.blind || (resource.summary.kind !== 'image' && resource.summary.kind !== 'sticker')) {
      recordPhotoStep('preview-skipped', !resource ? 'no-resource' : !resource.path ? 'no-path'
        : !resource.summary.available ? 'unavailable' : resource.summary.blind ? 'blind' : `kind-${resource.summary.kind}`)
      return null
    }
    const sticker = resource.summary.kind === 'sticker'
    // B359: this device's copy first — memory, then the disk cache by the object's storage path (outbox.ts writes a
    // sent picture under the same path), and the server only for what neither holds. B364 §4-5 7: a larger copy of the
    // same photo on the disk stands in for the one chosen; each copy has its own path, so its own entry.
    for (const option of photoSizesFrom(size)) {
      const path = option ? photoSizePath(resource.path, option) : resource.path
      const kept = path ? await this.cache?.read(path, maxPreviewBytes) ?? null : null
      if (kept && this.shows(chatId, request, resource.path) && previewMime(kept, sticker)) {
        recordPhotoStep('preview-cached', `${option ?? 'o'} bytes-${kept.length}`)
        return { bytes: Buffer.from(kept), size: option }
      }
    }
    // B364: the chosen copy from the server; a copy that is not there (404 · 403, or a channel grant's NOT_FOUND) is
    // remembered for a while and the original is fetched instead (§4-5 6).
    const got = size ? await this.copy(chatId, request, resource, size, limit, signal) : 'none'
    if (got !== 'none') return got
    // Automatic download decides only what is asked of the server (Data::AutoDownload::Should, data_auto_download.cpp:
    // 406-424): off asks nothing; a size the message carries is weighed before the request (B360), else the answer's
    // length is (download-media.ts).
    if (limit <= 0) { recordPhotoStep('preview-held', 'auto-download-off'); return null }
    const fileSize = resource.summary.size
    // #619 S4: the original is over the limit; the server's larger copy may be under it, and is what tdesktop weighs and draws
    // (the photo's Large, data_auto_download.cpp:406-424 · history_view_photo.cpp:577).
    const smaller = async (): Promise<{ bytes: Buffer; size: PhotoSizeName | null } | null> => {
      const less = await this.choose(chatId, request, photoSizeEdges.x)
      const got = less && less !== size ? await this.copy(chatId, request, resource, less, limit, signal) : 'none'
      return got === 'none' ? null : got
    }
    if (typeof fileSize === 'number' && fileSize >= Math.min(limit, maxPreviewBytes)) {
      const less = await smaller()
      if (!less) recordPhotoStep('preview-held', `size-${fileSize}`)
      return less
    }
    let bytes: Buffer
    try {
      bytes = await downloadMedia(this.credentials, resource, signal,
        () => { if (!this.shows(chatId, request, resource.path!)) throw new Error('Preview target changed') },
        () => {}, Math.min(limit, maxPreviewBytes))
    } catch (error) {
      // A picture over the preview cap lands here too; it stays one press away.
      recordPhotoStep('preview-failed', error instanceof Error ? error.message.slice(0, 60) : 'unknown')
      return error instanceof MediaTooLarge ? smaller() : this.failed(error)
    }
    if (this.closed || !previewMime(bytes, sticker)) {
      recordPhotoStep('preview-unreadable', this.closed ? 'closed' : `bytes-${bytes.length}`)
      bytes.fill(0); return null
    }
    // Kept on the disk for the next time (MediaCache.write copies; a blind resource never reaches here).
    writeOnce(this.cache, resource.path, bytes, 'photo')
    return { bytes, size: null }
  }

  // One server copy of a photo. 'none': it is not there, or nothing may be asked for it, so the original's turn.
  private async copy(chatId: string, request: MediaRequest, resource: MediaResource, size: PhotoSizeName, limit: number, signal: AbortSignal):
    Promise<{ bytes: Buffer; size: PhotoSizeName } | null | 'none'> {
    const path = photoSizePath(resource.path!, size)
    // #619 S17: a cell of the shared-media grid takes its small copy whatever automatic download says (tdesktop
    // overview_layout.cpp:599-608 wants the thumbnail always); the limit still holds back the original.
    const most = request.grid ? maxPreviewBytes : limit
    if (!path || most <= 0) return 'none'
    try {
      const got = await downloadMedia(this.credentials, { ...resource, path, summary: { ...resource.summary, size: undefined } }, signal,
        () => { if (!this.shows(chatId, request, resource.path!)) throw new Error('Preview target changed') }, () => {}, Math.min(most, maxPreviewBytes))
      if (!this.closed && previewMime(got, false)) { recordPhotoStep('preview-size', `${size} bytes-${got.length}`); writeOnce(this.cache, path, got, 'photo'); return { bytes: got, size } }
      got.fill(0)
      return 'none'
    } catch (error) {
      if ((error instanceof MediaFailure && (error.status === 404 || error.status === 403)) || error instanceof MediaGone) {
        this.missing.set(path, this.now() + photoSizeMissMs); recordPhotoStep('preview-size-missing', size); return 'none'
      }
      recordPhotoStep('preview-size-failed', error instanceof Error ? error.message.slice(0, 60) : 'unknown'); return this.failed(error)
    }
  }

  // #515: a line that dropped is told apart from an answer — the tile asks again by itself (photo-load.ts).
  private failed(error: unknown): null {
    if (!this.closed && lineFailure(error)) throw new PreviewInterrupted('Preview interrupted')
    return null
  }
  private forget(key: string): void {
    const preview = this.ready.get(key)
    if (!preview) return
    this.ready.delete(key)
    this.held = Math.max(0, this.held - preview.bytes.length)
    preview.bytes.fill(0)
  }

  // B263 observation 3: the bytes a sticker bubble is drawn from right now, for a forward of it to hold its own copy of.
  stickerBytes(chatId: string, messageId: string, version: string): { bytes: Buffer; mime: string } | null {
    const preview = this.ready.get(PhotoPreviews.key(chatId, { requestId: '', messageId, version, index: 0 }))
    return preview && !this.closed ? { bytes: preview.bytes, mime: preview.mime } : null
  }
  response(token: string, request: Request): Response {
    if (this.closed || !['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 403 })
    const preview = [...this.ready.values()].find(value => value.token === token)
    if (!preview) return new Response(null, { status: 403 })
    return new Response(request.method === 'HEAD' ? null : new Uint8Array(preview.bytes), { headers: {
      'Content-Type': preview.mime, 'Content-Length': String(preview.bytes.length), 'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox" } })
  }

  // B558: the person stopped the picture loading in this bubble — the request stops too unless another place still
  // waits for the same object (shared-downloads.ts). What was already held stays.
  cancel(chatId: string, request: MediaRequest): void {
    const key = PhotoPreviews.key(chatId, request)
    for (const size of photoSizesFrom('m')) this.stops.get(PhotoPreviews.sized(key, size))?.abort(new Error('Preview cancelled'))
  }
  // Review 12-02 15:3x ① (PhotoData::clearLocalCache, data_photo.cpp:208-222 — its loads cancelled too): a message gone from
  // the room lets go of every picture held for it here, and the loads still on their way stop.
  forgetMessage(chatId: string, messageId: string): void {
    const prefix = JSON.stringify([chatId, messageId]).slice(0, -1) + ','
    for (const key of [...this.ready.keys()]) if (key.startsWith(prefix)) this.forget(key)
    for (const key of [...this.thumbs.keys()]) if (key.startsWith(prefix)) this.thumbs.delete(key)
    for (const [key, stop] of [...this.stops]) if (key.startsWith(prefix)) stop.abort(new Error('Preview cancelled'))
  }
  clear(): void { for (const key of [...this.ready.keys()]) this.forget(key); this.thumbs.clear() }
  close(): void { this.closed = true; this.clear(); this.loading.clear() }
}
