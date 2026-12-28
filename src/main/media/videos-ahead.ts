// #163 (contracts/auto-download.md §3 · §7): a video under the person's limit is fetched into the account's media cache while
// its place is on screen, so a press opens it at once. It is only fetched: nothing plays and nothing is marked as seen.
// tdesktop starts an automatic load when a visible message is drawn (Gif::draw → DocumentMedia::automaticLoad,
// history_view_gif.cpp:607) under a limit for each kind of peer (data_auto_download.cpp:90-104). Here:
// - the message does not say how large its video is, so the first 1 KiB is asked for: the answer's Content-Range says it. A
//   video over the limit costs that and nothing more, once while the app runs.
// - two at a time, the last shown first; one that leaves the screen stops, and what came is kept (RangedVideo.close).
// - while the person has an attachment open, nothing is fetched ahead: what was asked for goes first.
// - #1211: a video the person opened is read to its end after its viewer closed, whatever its size and whether its place is still on screen: before
//   any of those, one at a time, and again once the line is back. Opened again or saved, nothing is left to fetch.
// - the cache's own limits hold (1 GiB, a month: media-cache-table.ts); no file is written outside it.
import type { MediaCache } from '../accounts/media-cache'
import { maxReceivedMediaBytes } from '../../shared/media-limits'
import { keptSize, keptWhole, RangedVideo, type RangeFetch, wholeInMemory } from './ranged-video'

export const videosAtOnce = 2
export const probeBytes = 1024
export { wholeInMemory }
const mostOpened = 20
export interface AheadVideo { path: string; share?: string; range: RangeFetch }
type Cache = Pick<MediaCache, 'has' | 'read' | 'write' | 'delete'>
interface Wanted { resolve(): AheadVideo | null; limit(): number; abort: AbortController | null; done: boolean; opened?: true }

export class VideosAhead {
  private readonly wanted = new Map<string, Wanted>()
  private readonly sizes = new Map<string, number>()
  // Day security pass 12-02 (P3): one that keeps failing is not fetched over and over as its line scrolls by — three times,
  // then it waits for a press while the account is open.
  private readonly failures = new Map<string, number>()
  private running = 0
  // What comes now: two readers of one video would each keep only its own parts.
  private readonly coming = new Set<string>()
  private locked = false
  private apart: string | null = null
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
  // #1211: the viewer of a video closed with some of it still to come. `resolve`: null once the message is not to be read any more.
  toEnd(key: string, resolve: () => AheadVideo | null): void {
    if (this.closed) return
    const id = `opened/${key}`, abort = this.wanted.get(id)?.abort ?? null
    this.wanted.delete(id)
    this.wanted.set(id, { resolve, limit: () => maxReceivedMediaBytes - 1, abort, done: false, opened: true })
    const opened = [...this.wanted.keys()].filter(other => this.wanted.get(other)!.opened)
    if (opened.length > mostOpened) this.hide(opened[0]!)
    this.pump()
  }
  // The line is back: what it stopped of the opened ones goes on.
  again(): void {
    for (const entry of this.wanted.values()) if (entry.opened && entry.done) { entry.done = false; const path = entry.resolve()?.path; if (path) this.failures.delete(path) }
    this.pump()
  }
  // Under the lock nothing comes; the opened ones go on after it.
  lock(locked: boolean): void {
    this.locked = locked
    if (locked) { this.clear(); for (const entry of this.wanted.values()) entry.abort?.abort() } else this.pump()
  }
  // The person opened an attachment (true) or closed it.
  hold(held: boolean): void {
    this.held = held
    if (held) for (const entry of this.wanted.values()) entry.abort?.abort()
    else this.pump()
  }
  // #453: the one that plays in its card now (channel-films.ts) reads itself; fetched ahead too, its parts would be asked for twice.
  makeWay(path: string | null): void {
    this.apart = path
    if (path) for (const entry of this.wanted.values()) if (entry.abort && entry.resolve()?.path === path) entry.abort.abort()
    this.pump()
  }
  clear(): void { for (const [key, entry] of [...this.wanted]) if (!entry.opened) this.hide(key) }
  close(): void { this.closed = true; for (const key of [...this.wanted.keys()]) this.hide(key) }

  private pump(): void {
    if (this.closed || this.held || this.locked) return
    const waiting = [...this.wanted].reverse()
    for (const [key, entry] of [...waiting.filter(([, item]) => item.opened), ...waiting.filter(([, item]) => !item.opened)]) {
      if (this.running >= videosAtOnce) return
      if (entry.done || entry.abort) continue
      if (entry.opened && [...this.wanted.values()].some(other => other.opened && other.abort)) continue
      const path = entry.resolve()?.path
      if (path !== undefined && (path === this.apart || this.coming.has(path))) continue
      if (path !== undefined) this.coming.add(path)
      const abort = new AbortController()
      entry.abort = abort; this.running++
      // One that failed waits to be shown again (the line's return shows it): the reader has tried again by itself (range-retry.ts).
      void this.fetch(entry, abort.signal).then(() => true, () => {
        const failed = abort.signal.aborted ? undefined : entry.resolve()?.path
        if (failed) this.failures.set(failed, (this.failures.get(failed) ?? 0) + 1)
        return false
      }).then(here => {
        this.running--
        if (path !== undefined) this.coming.delete(path)
        // The same place may have been asked again meanwhile: its new entry carries this abort (show).
        const now = this.wanted.get(key)
        if (now?.abort === abort) { now.abort = null; if (now === entry) { now.done = !abort.signal.aborted; if (now.opened && here && now.done) this.wanted.delete(key) } }
        this.pump()
      })
    }
  }
  private async fetch(entry: Wanted, signal: AbortSignal): Promise<void> {
    const video = entry.resolve(), limit = entry.limit()
    if (!video || limit <= 0 || (this.sizes.get(video.path) ?? 0) > limit || (this.failures.get(video.path) ?? 0) >= 3) return
    if (await this.cache.has(video.path) || await keptWhole(this.cache, video.path)) return
    signal.throwIfAborted()
    // Begun already: what is kept says how large it is.
    const begun = this.sizes.has(video.path) ? null : await keptSize(this.cache, video.path)
    if (begun) this.sizes.set(video.path, begun)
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
