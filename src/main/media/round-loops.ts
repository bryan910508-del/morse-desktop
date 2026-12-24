import { randomUUID } from 'node:crypto'
import { maxReceivedMediaBytes } from '../../shared/media-limits'
import type { MediaRequest } from '../../shared/media'
import type { MediaCache } from '../accounts/media-cache'
import type { ReadCredentials } from '../network/firestore-rpc'
import { storageRange } from './download-media'
import { downloadToEnd } from './download-to-end'
import type { MediaResource } from './media-document'
import { lineFailure } from './preview-interrupted'
import { keptWhole, type RangeFetch, RangedVideo } from './ranged-video'
import { rangeResponse } from './range-response'
import { writeOnce } from './shared-downloads'

// #631 (the user 12-23): a round video plays by itself in its bubble, silent and over again, while it is on screen
// (tdesktop Gif::draw → playAnimation(true), history_view_gif.cpp:693; iOS scheduleAutoplayIfAllowed; Android syncAutoplay).
// The window asks for one as its place comes on screen and lets it go as it leaves (history/round-loop.ts). Several may be
// open at once, beside the one attachment the person opened (media-session.ts) — nothing here says that anyone watched it.
//
// - What this device has is played whatever its size; anything else only up to `limit` (roundLoopLimit, auto-download.ts).
//   One over it costs its first piece, 1 MiB, once while the app runs.
// - It plays as it comes (ranged-video.ts), and what came is kept: shown again, it goes on from there. One that cannot be read
//   in pieces, or that the window could not play so (`whole`), is played once all of it is here.
interface Loop { requestId: string; find(): string | null; path: string; ranged: RangedVideo | null; bytes: Buffer | null; mime: string }
export class RoundLoops {
  private readonly loops = new Map<string, Loop>()
  private readonly asked = new Map<string, AbortController>()
  private readonly tooLarge = new Map<string, number>()
  private closed = false
  constructor(private readonly credentials: ReadCredentials, private readonly resolve: (chatId: string, request: MediaRequest) => MediaResource | null,
    private readonly cache: Pick<MediaCache, 'has' | 'read' | 'write' | 'delete'>,
    private readonly range = (resource: MediaResource): RangeFetch => storageRange(credentials, resource.path!, undefined, resource.shared),
    private readonly download: typeof downloadToEnd = downloadToEnd) {}

  // The address's last part, or null: this one does not play by itself. What the line did not let through is thrown — it may be asked again.
  async open(chatId: string, request: MediaRequest, limit: number, whole = false): Promise<string | null> {
    const find = (): MediaResource | null => {
      const each = this.closed ? null : this.resolve(chatId, request)
      return each?.path && each.round && each.summary.available && !each.summary.blind ? each : null
    }
    const resource = find(), path = resource?.path
    if (!resource || !path) return null
    const stop = new AbortController(), current = (): void => {
      stop.signal.throwIfAborted()
      if (find()?.path !== path) throw new Error('Video changed')
    }
    this.asked.get(request.requestId)?.abort(); this.asked.set(request.requestId, stop)
    const loop: Loop = { requestId: request.requestId, find: () => find()?.path ?? null, path, ranged: null, bytes: null, mime: 'video/mp4' }
    try {
      const has = await this.cache.has(path)
      loop.bytes = has ? await this.cache.read(path, maxReceivedMediaBytes) : null
      if (!loop.bytes && !await this.fetch(loop, resource, has || await keptWhole(this.cache, path) ? maxReceivedMediaBytes : limit, whole, stop.signal, current)) return null
      current()
    } catch (error) {
      loop.ranged?.close(); loop.bytes?.fill(0)
      if (stop.signal.aborted || find()?.path !== path || !lineFailure(error)) return null
      throw error
    } finally { if (this.asked.get(request.requestId) === stop) this.asked.delete(request.requestId) }
    if (loop.bytes) {
      if (loop.bytes.toString('latin1', 4, 8) !== 'ftyp') { loop.bytes.fill(0); return null }
      if (loop.bytes.toString('latin1', 8, 12) === 'qt  ') loop.mime = 'video/quicktime'
    }
    const token = randomUUID()
    this.loops.set(token, loop)
    return token
  }
  private async fetch(loop: Loop, resource: MediaResource, limit: number, whole: boolean, signal: AbortSignal, current: () => void): Promise<boolean> {
    const { path } = loop
    if (limit <= 0 || (this.tooLarge.get(path) ?? 0) > limit) return false
    const over = (total: number): boolean => { if (total > limit) this.tooLarge.set(path, total); return total > limit }
    const ranged = new RangedVideo(this.credentials, path, this.range(resource), this.cache, current), stop = (): void => ranged.close()
    let refused = false
    signal.addEventListener('abort', stop, { once: true })
    try {
      if (await ranged.start(total => !(refused = over(total))) === 'stream') {
        if (whole) await ranged.finish()
        loop.ranged = ranged; loop.mime = ranged.mime
        return true
      }
    } catch (error) { ranged.close(); throw error }
    finally { signal.removeEventListener('abort', stop) }
    ranged.close()
    if (refused) return false
    loop.bytes = await this.download(this.credentials, resource, signal, current, (loaded, total) => { if (over(total ?? loaded)) { refused = true; throw new Error('Over the limit') } })
      .catch(error => { if (refused) return null; throw error })
    if (loop.bytes) writeOnce(this.cache, path, loop.bytes)
    return loop.bytes !== null
  }
  close(requestId: string): void {
    this.asked.get(requestId)?.abort()
    for (const [token, loop] of this.loops) if (loop.requestId === requestId) this.drop(token, loop)
  }
  private drop(token: string, loop: Loop): void { this.loops.delete(token); loop.ranged?.close(); loop.bytes?.fill(0) }
  response(token: string, request: Request): Response {
    const loop = this.loops.get(token)
    if (!loop || !['GET', 'HEAD'].includes(request.method) || loop.find() !== loop.path) return new Response(null, { status: 403 })
    return loop.bytes ? rangeResponse(loop.bytes, loop.mime, request) : loop.ranged!.response(request)
  }
  clear(): void {
    for (const stop of this.asked.values()) stop.abort()
    for (const [token, loop] of [...this.loops]) this.drop(token, loop)
  }
  end(): void { this.closed = true; this.clear() }
}
