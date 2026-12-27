// #163 (contracts/auto-download.md §3 · §7): a video under the person's limit is fetched into the account's media cache while
// its place is on screen, so a press opens it at once. It is only fetched: nothing plays and nothing is marked as seen.
// tdesktop starts an automatic load when a visible message is drawn (Gif::draw → DocumentMedia::automaticLoad,
// history_view_gif.cpp:607) under a limit for each kind of peer (data_auto_download.cpp:90-104). Here:
// - the message does not say how large its video is, so the first 1 KiB is asked for: the answer's Content-Range says it. A
//   video over the limit costs that and nothing more, once while the app runs.
// - two at a time, the last shown first; one that leaves the screen stops, and what came is kept (RangedVideo.close).
// - while the person has an attachment open, nothing is fetched ahead: what was asked for goes first.
// - the cache's own limits hold (1 GiB, a month: media-cache-table.ts); no file is written outside it.
import type { MediaCache } from '../accounts/media-cache'
import { keptWhole, RangedVideo, type RangeFetch } from './ranged-video'

export const videosAtOnce = 2
export const probeBytes = 1024
// Up to this size the video is put together and kept as one file (as a watched one is); a larger one stays in its slices,
// so fetching ahead never holds a whole large file in memory.
export const wholeInMemory = 32 * 1024 * 1024
export interface AheadVideo { path: string; share?: string; range: RangeFetch }
type Cache = Pick<MediaCache, 'has' | 'read' | 'write' | 'delete'>
interface Wanted { resolve(): AheadVideo | null; limit(): number; abort: AbortController | null; done: boolean }

export class VideosAhead {
  private readonly wanted = new Map<string, Wanted>()
  private readonly sizes = new Map<string, number>()
  // Day security pass 12-02 (P3): one that keeps failing is not fetched over and over as its line scrolls by — three times,
  // then it waits for a press while the account is open.
  private readonly failures = new Map<string, number>()
  private running = 0
  private held = false
  private closed = false
  constructor(private readonly account: object, private readonly cache: Cache) {}

  // The place came on screen. Asked again for the same place (the line is back, the setting changed), it is looked at anew.
  show(key: string, resolve: () => AheadVideo | null, limit: () => number): void {
    if (this.closed) return
    const abort = this.wanted.get(key)?.abort ?? null
    this.wanted.delete(key)
    this.wanted.set(key, { resolve, limit, abort, done: false })
    this.pump()
  }
  // …and left it.
  hide(key: string): void {
    const entry = this.wanted.get(key)
    this.wanted.delete(key); entry?.abort?.abort()
  }
  // The person opened an attachment (true) or closed it.
  hold(held: boolean): void {
    this.held = held
    if (held) for (const entry of this.wanted.values()) entry.abort?.abort()
    else this.pump()
  }
  clear(): void { for (const key of [...this.wanted.keys()]) this.hide(key) }
  close(): void { this.closed = true; this.clear() }

  private pump(): void {
    if (this.closed || this.held) return
    for (const [key, entry] of [...this.wanted].reverse()) {
      if (this.running >= videosAtOnce) return
      if (entry.done || entry.abort) continue
      const abort = new AbortController()
      entry.abort = abort; this.running++
      // One that failed waits to be shown again (the line's return shows it): the reader has tried again by itself (range-retry.ts).
      void this.fetch(entry, abort.signal).catch(() => {
        const path = abort.signal.aborted ? undefined : entry.resolve()?.path
        if (path) this.failures.set(path, (this.failures.get(path) ?? 0) + 1)
      }).then(() => {
        this.running--
        // The same place may have been asked again meanwhile: its new entry carries this abort (show).
        const now = this.wanted.get(key)
        if (now?.abort === abort) { now.abort = null; if (now === entry) now.done = !abort.signal.aborted }
        this.pump()
      })
    }
  }
  private async fetch(entry: Wanted, signal: AbortSignal): Promise<void> {
    const video = entry.resolve(), limit = entry.limit()
    if (!video || limit <= 0 || (this.sizes.get(video.path) ?? 0) > limit || (this.failures.get(video.path) ?? 0) >= 3) return
    if (await this.cache.has(video.path) || await keptWhole(this.cache, video.path)) return
    signal.throwIfAborted()
    if (!this.sizes.has(video.path)) {
      const first = await video.range(0, probeBytes - 1, signal)
      const streams = first.status === 206 && Boolean(first.total) && first.bytes.toString('latin1', 4, 8) === 'ftyp'
      first.bytes.fill(0)
      // Not a file that can be read in ranges (§7-3): fetched whole when it is opened, as before.
      this.sizes.set(video.path, streams ? first.total! : Number.POSITIVE_INFINITY)
      signal.throwIfAborted()
    }
    if (this.sizes.get(video.path)! > limit) return
    const ranged = new RangedVideo(this.account, video.path, video.range, this.cache, () => {
      signal.throwIfAborted()
      if (entry.resolve()?.path !== video.path) throw new Error('Video changed')
    }, video.share)
    const stop = (): void => ranged.close()
    signal.addEventListener('abort', stop, { once: true })
    try {
      if (await ranged.start(total => total <= limit) !== 'stream') return
      if (ranged.total > wholeInMemory) await ranged.fill(); else await ranged.finish()
    } finally { signal.removeEventListener('abort', stop); ranged.close() }
  }
}
