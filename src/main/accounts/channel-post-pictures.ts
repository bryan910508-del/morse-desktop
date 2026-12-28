import type { ChannelHomeImage } from '../../shared/channel-home'
import { backgroundImageInfo } from '../../shared/background-photo-bytes'
import type { ReadCredentials } from '../network/firestore-rpc'
import { downloadChannelPostMedia } from '../network/channel-post-media'
import { photoToken } from './userpic-cache'
import { holdsImage, rememberedImage, rememberImage } from './userpic-images'
import { autoDownloadFor } from './auto-download-limits'
import { mediaCacheFor } from './media-cache'
import { writeOnce } from '../media/shared-downloads'
import { lineFailure } from '../media/preview-interrupted'
import { photoSizeMissMs, photoSizePath, photoSizesFrom, pickPhotoSize, type PhotoSizeName } from '../../shared/photo-sizes'

// The pictures of channel posts: the first one of every post in the channel tab's feed, and the ones a post shows in
// the channel itself. storage.rules reads of channel_posts and channel_video_thumbs are authorizedMediaRead, so every
// one goes through the grant an opened post uses.
// Like Data::PhotoMedia a picture that has been drawn keeps its bytes for this run of the app, and like every other
// file it is kept in the account's cache (Storage::Cache::Database) as well, so a post scrolling back into the list,
// a channel opened again, or a restart draws it without fetching it a second time. Each picture has one address for
// this run, so the window itself keeps drawing what it already has.
// What a picture is: the object to read (the post's 480px preview when it carries one), and what to draw meanwhile.
// B364 sizing: the device pixels the picture's place needs, the original's long side and when the post was made — a
// server copy is taken when one fills the place (photo-sizes.ts); without it the original.
export interface PictureSource { path: string; video: boolean; postId: string; blur: string; width: number; height: number
  sizing?: { need: number; longEdge: number | null; createdAt: number | null } }
interface ImageEntry { key: string; path: string; video: boolean; postId: string; blur: string; width: number; height: number; token: string; abort: AbortController; started: boolean; value: ChannelHomeImage
  // The person pressed its arrow: no automatic-download limit holds it back.
  asked: boolean
  dropped?: boolean
  // #619 S16: the need a larger copy was last asked for, while the smaller one stays drawn.
  larger?: number
  // How long its reading may take; `late`: the time was up once, and it was begun again by itself.
  timer?: AbortSignal; late?: boolean
  sizing?: PictureSource['sizing'] }
// A picture already shown: what its address stands for, so the window may draw it again at any time this run. `object`
// is the object its bytes are — the original's path, or a server copy's (B364).
// `address`: what its URL ends with — the same one again when its channel is opened again (#638), or the window draws it anew.
interface DrawnPicture { path: string; object: string; mime: string; width: number; height: number; address: string }
const idleImage = (source: { video: boolean; blur?: string; width?: number; height?: number }): ChannelHomeImage =>
  ({ status: 'idle', url: null, width: source.width ?? 0, height: source.height ?? 0, video: source.video, blur: source.blur ?? '' })
const maxImageBytes = 4 * 1024 * 1024, maxImagePixels = 50 * 1024 * 1024
const maxDrawnPictures = 512
// How many are read at once; the ones on screen come first (setWanted's order).
const maxReads = 4
const displayLimits = { maxBytes: maxImageBytes, maxPixels: maxImagePixels }

// ChannelFeedTimelineCachedImage: the first picture of each post in the feed, read like channel photos
// and served to the window only while the channel tab is open.
export class ChannelPostPictures {
  private wanted: string[] = []
  private entries = new Map<string, ImageEntry>()
  private drawn = new Map<string, DrawnPicture>()
  private jobs = new Set<Promise<void>>()
  private closed = false
  // B364 §4-5 6: a server copy that answered «none», by its object name, until when — memory only.
  private readonly missing = new Map<string, number>()
  constructor(private readonly auth: ReadCredentials, private readonly source: (key: string) => PictureSource,
    private readonly changed: () => void, private readonly route: '__channel-home-image' | '__channel-post-picture' | '__post-card-picture' = '__channel-home-image',
    private readonly since: (() => Promise<number | null>) | null = null) {}
  snapshot(key: string): ChannelHomeImage | null {
    try {
      const source = this.source(key), entry = this.entries.get(key)
      if (!entry || entry.path !== source.path) return idleImage(source)
      return { ...entry.value }
    } catch { return null }
  }
  private validate(entry: ImageEntry): void {
    this.auth.signal.throwIfAborted(); entry.abort.signal.throwIfAborted()
    if (this.closed || this.entries.get(entry.key) !== entry || !this.wanted.includes(entry.key) || this.source(entry.key).path !== entry.path) throw new Error('Post picture changed')
  }
  private release(entry: ImageEntry): void { entry.abort.abort() }
  // #619 S11: whether the place that shows it is here now. A channel left while its pictures were on their way is no failure of
  // theirs (tdesktop: the loader belongs to the photo, not to the view, data_photo.cpp:335-350); they are asked for again there.
  private shows(entry: ImageEntry): boolean { try { return !this.closed && this.source(entry.key).path === entry.path } catch { return false } }
  // #616: not here, and not asked for by itself again: the picture draws the download arrow, whose press asks for it. «error»
  // is one the person asked for that did not come; it is drawn without the arrow, and a press opens the post.
  private hold(entry: ImageEntry, pressed = false): void { if (entry.value.status !== 'ready') entry.value = { ...idleImage(entry), status: pressed ? 'error' : 'held' } }
  fetch(key: string): void {
    const entry = this.entries.get(key)
    if (this.closed || !entry || entry.value.status !== 'held') return
    entry.asked = true; entry.started = false; entry.value = { ...idleImage(entry), status: 'loading' }
    this.wanted = [key, ...this.wanted.filter(each => each !== key)]
    this.pump(); this.changed()
  }
  // Automatic download was turned on or raised: what it held back is asked for (as a chat's photos are, photo-load.ts).
  allowedMore(): void {
    let more = false
    for (const entry of this.entries.values()) if (entry.value.status === 'held') { entry.started = false; entry.value = idleImage(entry); more = true }
    if (more) { this.pump(); this.changed() }
  }
  // The keys in the order they are read. An empty list is a place left: what was coming stops, and what failed is forgotten.
  setWanted(keys: string[]): void { if (this.closed) return; this.wanted = [...new Set(keys)]; this.prune() }
  // A place left that keeps what it shows (#638, the channels tab): the pictures here stay, the rest goes as with an empty list.
  rest(): void {
    if (this.closed) return
    for (const [key, entry] of this.entries) if (entry.value.status !== 'ready') { this.entries.delete(key); this.release(entry) }
    this.wanted = this.wanted.filter(key => this.entries.has(key))
  }
  prune(): void {
    if (this.closed) return
    const sources = new Map<string, PictureSource>()
    for (const key of this.wanted) { try { sources.set(key, this.source(key)) } catch { /* no picture */ } }
    for (const [key, entry] of this.entries) if (sources.get(key)?.path !== entry.path) { this.entries.delete(key); this.release(entry) }
    for (const entry of this.entries.values()) if (entry.dropped) { entry.dropped = false; entry.started = false; if (entry.value.status !== 'ready') entry.value = idleImage(entry) }
    for (const [key, source] of sources) if (!this.entries.has(key)) {
      const token = photoToken('post-picture', source.path)
      const entry: ImageEntry = { key, ...source, token, abort: new AbortController(), started: false, asked: false, value: idleImage(source) }
      // PhotoMedia: a picture still in memory is drawn in the same frame, without a read of any kind.
      const shown = this.drawn.get(token)
      if (shown && shown.path === source.path && holdsImage(shown.object)) {
        entry.started = true
        entry.value = { status: 'ready', url: `morse://app/${this.route}/${shown.address}`, width: shown.width, height: shown.height, video: source.video, blur: source.blur }
      }
      this.entries.set(key, entry)
    }
    for (const [key, source] of sources) this.outgrown(this.entries.get(key)!, source)
    this.pump()
  }
  // #619 S16: the place grew (a wider list, a sharper screen) past the server copy drawn in it: a larger one is read, and the one drawn stays until
  // it is here (tdesktop makes its picture anew from the Large when the size × the scale changes, history_view_photo.cpp:574-593). Never a smaller one.
  private outgrown(entry: ImageEntry, source: PictureSource): void {
    entry.sizing = source.sizing
    const need = source.sizing?.need ?? 0, shown = this.drawn.get(entry.token)
    if (entry.value.status !== 'ready' || !shown || shown.object === entry.path || Math.max(shown.width, shown.height) >= need || (entry.larger ?? 0) >= need) return
    entry.larger = need; entry.started = false
  }
  private pump(): void {
    if (this.closed) return
    for (const key of this.wanted) {
      if (this.jobs.size >= maxReads) break
      const entry = this.entries.get(key)
      if (!entry || entry.started || !this.shows(entry)) continue
      entry.started = true; if (entry.value.status !== 'ready') entry.value = { ...idleImage(entry), status: 'loading' }
      const task = Promise.resolve().then(() => this.download(entry)).catch(error => {
        if (this.entries.get(key) !== entry || entry.abort.signal.aborted) return
        if (!this.shows(entry)) { entry.started = false; if (entry.value.status !== 'ready') entry.value = idleImage(entry); return }
        // One whose time was up is a slow line, not a refusal: begun once more at once, with more time, then as a line that dropped.
        const slow = entry.timer?.aborted === true
        if (slow && !entry.late) { entry.late = true; entry.started = false; if (entry.value.status !== 'ready') entry.value = idleImage(entry); return }
        // A line that dropped is asked again with the next list the server sends (prune), and by a press before that.
        entry.dropped = slow || lineFailure(error)
        this.hold(entry, entry.asked && !entry.dropped); entry.asked = false
      }).finally(() => { this.jobs.delete(task); if (!this.closed) { this.pump(); this.changed() } })
      this.jobs.add(task)
    }
  }
  // storage.rules channel_posts/channel_video_thumbs: read is authorizedMediaRead(fileName), so the picture of a post
  // is read through the same grant the opened post uses (authorizeMorseMediaRead). Without it Storage refuses, and the
  // feed drew «첨부 N개» where the picture belongs.
  private async download(entry: ImageEntry): Promise<void> {
    entry.timer = undefined
    this.validate(entry)
    const size = await this.choose(entry)
    this.validate(entry)
    // FileLoader::tryLoadLocal(): what this account already has is never fetched again — B364 §4-5 7: a larger server
    // copy of the same picture, or the original, stands in for the copy chosen.
    const cache = mediaCacheFor(this.auth)
    for (const option of photoSizesFrom(size)) {
      const object = option ? photoSizePath(entry.path, option) : entry.path
      const stored = object ? await cache?.read(object, maxImageBytes) : null
      if (!stored || !object) continue
      try { this.validate(entry) } catch (error) { stored.fill(0); throw error }
      try { this.accept(entry, stored, object); return } catch { stored.fill(0) /* An unusable copy is fetched again. */ }
    }
    // B360: a channel's pictures follow the person's «채널» automatic download limit, as tdesktop's broadcast channels do
    // (SourceFromPeer → Source::Channel, data_auto_download.cpp:50-58). Off asks the server for nothing (the picture
    // stays its placeholder, under a download arrow, #616); a limit under the feed's own cap lowers it, and the object's size is weighed before its
    // bytes (channel-post-media.ts). What is kept above is shown whatever the limit.
    const limit = entry.asked ? maxImageBytes : autoDownloadFor(this.auth, 'channel', maxImageBytes)
    if (limit <= 0) { this.hold(entry); return }
    entry.timer = AbortSignal.timeout(entry.late ? 120_000 : 45_000)
    const signal = AbortSignal.any([this.auth.signal, entry.abort.signal, entry.timer])
    // B364: the chosen server copy through the same grant (authorizeMorseMediaRead allows a copy of the post's own
    // picture); one that is not there — or not given (403), or failing in any way but a cancel — is remembered for a while
    // and the original is read instead (§4-5 6; review 11-30 01:0x: before, only MediaGone fell back).
    const copy = size ? photoSizePath(entry.path, size) : null
    let object = entry.path, bytes: Buffer | null = null
    if (copy) {
      try { bytes = await downloadChannelPostMedia(this.auth, copy, entry.postId, signal, () => this.validate(entry), Math.min(limit, maxImageBytes), () => {}, limit < maxImageBytes); object = copy }
      catch {
        // A cancel, or a picture no longer wanted, is not a missing copy.
        signal.throwIfAborted(); this.validate(entry)
        this.missing.set(copy, Date.now() + photoSizeMissMs)
      }
    }
    bytes ??= await downloadChannelPostMedia(this.auth, entry.path, entry.postId, signal, () => this.validate(entry), Math.min(limit, maxImageBytes), () => {}, limit < maxImageBytes)
    try {
      signal.throwIfAborted(); this.validate(entry)
      this.accept(entry, bytes, object)
      writeOnce(cache, object, bytes, 'channel')
    } catch (error) { bytes.fill(0); throw error }
  }
  // B364 §4-5: which server copy this picture draws (null: the original).
  private async choose(entry: ImageEntry): Promise<PhotoSizeName | null> {
    if (!this.since || !entry.sizing || entry.video) return null
    const size = pickPhotoSize({ path: entry.path, need: entry.sizing.need, longEdge: entry.sizing.longEdge, createdAt: entry.sizing.createdAt,
      since: await this.since(), now: Date.now() })
    const copy = size ? photoSizePath(entry.path, size) : null
    const until = copy ? this.missing.get(copy) : undefined
    if (until !== undefined && until > Date.now()) return null
    if (until !== undefined) this.missing.delete(copy!)
    return size
  }
  // The same size check whether the picture was downloaded or read from memory or from the cache file.
  private accept(entry: ImageEntry, bytes: Buffer, object: string): void {
    const info = backgroundImageInfo(bytes)
    if (info.width * info.height > maxImagePixels) throw new Error('Post picture dimensions too large')
    const before = entry.value.status === 'ready' ? Math.max(entry.value.width, entry.value.height) : 0
    if (before && Math.max(info.width, info.height) <= before) return
    rememberImage(object, bytes, info.type)
    // The address stands for the post's picture; a larger copy of it says so, or the window would keep the one it has.
    const shown = this.drawn.get(entry.token), address = shown?.width === info.width ? shown.address : `${entry.token}${before ? `/${info.width}` : ''}`
    this.drawn.delete(entry.token)
    this.drawn.set(entry.token, { path: entry.path, object, mime: info.type, width: info.width, height: info.height, address })
    while (this.drawn.size > maxDrawnPictures) {
      const oldest = this.drawn.keys().next().value!
      if (oldest === entry.token) break
      this.drawn.delete(oldest)
    }
    entry.value = { status: 'ready', url: `morse://app/${this.route}/${address}`, width: info.width, height: info.height, video: entry.video, blur: entry.blur }
  }
  async response(token: string, request: Request): Promise<Response> {
    try {
      const shown = this.drawn.get(token.split('/')[0]!)
      if (this.closed || !shown || !['GET', 'HEAD'].includes(request.method)) throw new Error('Unavailable post picture')
      const held = rememberedImage(shown.object, displayLimits) ?? await this.stored(shown)
      if (!held) throw new Error('Unavailable post picture')
      return new Response(request.method === 'HEAD' ? null : new Uint8Array(held.bytes), { headers: {
        'Content-Type': held.mime, 'Content-Length': String(held.bytes.length), 'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox"
      } })
    } catch { return new Response(null, { status: 403 }) }
  }
  // A picture the memory store had to give up is read back from the account's cache file, so its address keeps working.
  private async stored(shown: DrawnPicture): Promise<{ bytes: Buffer; mime: string } | null> {
    const bytes = await mediaCacheFor(this.auth)?.read(shown.object, maxImageBytes)
    if (!bytes) return null
    if (this.closed || !this.drawn.has(photoToken('post-picture', shown.path))) { bytes.fill(0); return null }
    try {
      const info = backgroundImageInfo(bytes)
      if (info.width * info.height > maxImagePixels) throw new Error('Post picture dimensions too large')
      rememberImage(shown.object, bytes, info.type)
      return { bytes, mime: info.type }
    } catch { bytes.fill(0); return null }
  }
  clear(): void { this.wanted = []; for (const entry of this.entries.values()) this.release(entry); this.entries.clear() }
  close(): void { this.closed = true; this.clear(); this.drawn.clear() }
}
