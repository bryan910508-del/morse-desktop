import type { MediaCacheType } from '../../shared/cache-types'
// B560: one download per stored object at a time, for each account — tdesktop keeps one loader per file
// (data/data_cloud_file.cpp:248-262: a second ask finds `file.loader` and only widens it) and one PhotoData per photo
// (data/data_session.cpp:3735-3743), so a bubble, a grid cell and the viewer never fetch the same file twice at once.
// Here a picture being drawn and the viewer opened on it, or a channel picture in the feed, the channel screen and a
// discussion card, each fetched the same object again until one of them had written it to the disk cache.
//
// What a caller is given is its own copy (callers zero their bytes when they let go of them); the download stops only
// when every caller waiting for it has stopped; and the result is written to the disk once (writeOnce).
// Limits: an object's size does not change, so a download bounded by a smaller limit (automatic download) that succeeds
// fits a larger ask too, and every caller is held to its own limit on delivery. One that fails is never handed to an
// ask with a larger limit: those start their own download then (the effect of tdesktop's increaseLoadSize, :252-254),
// costing at most the request each would have made alone.
export type DownloadProgress = (loaded: number, total: number | null) => void
export interface DownloadLimit {
  maxBytes: number
  // Whether a result of this length is over this caller's own limit, and the failure it gets then.
  over(length: number): boolean
  error(): Error
}
type Start = (signal: AbortSignal, check: () => void, progress: DownloadProgress) => Promise<Buffer>
interface Waiter { limit: DownloadLimit; current: () => void; progress: DownloadProgress; signal: AbortSignal; abort: () => void
  start: Start; running?: Running; resolve(bytes: Buffer): void; reject(error: unknown): void; done: boolean }
interface Running { maxBytes: number; controller: AbortController; waiters: Set<Waiter>; started: boolean; settled: boolean; written: boolean }

const tables = new WeakMap<object, Map<string, Running>>()
// The download each handed-out copy came from, so the disk write happens once for all of them.
const sources = new WeakMap<Buffer, Running>()

// The key of a stored object: its path, and for a channel post's object the post its read is granted through.
export function objectKey(path: string, grantPostId?: string): string { return grantPostId ? `g\n${grantPostId}\n${path}` : `o\n${path}` }

export function sharedDownload(account: object, key: string, limit: DownloadLimit, signal: AbortSignal, current: () => void,
  progress: DownloadProgress, start: Start): Promise<Buffer> {
  if (signal.aborted) return Promise.reject(signal.reason)
  let table = tables.get(account)
  if (!table) tables.set(account, table = new Map())
  let running = table.get(key)
  if (!running || running.settled || running.controller.signal.aborted) {
    running = fresh(limit.maxBytes)
    table.set(key, running)
  }
  const joined = running
  const result = new Promise<Buffer>((resolve, reject) => {
    const waiter: Waiter = { limit, current, progress, signal, start, resolve, reject, done: false, abort: () => drop(waiter.running!, waiter, signal.reason) }
    attach(joined, waiter)
    signal.addEventListener('abort', waiter.abort, { once: true })
  })
  if (!joined.started) launch(table, key, joined, start)
  return result
}
const fresh = (maxBytes: number): Running => ({ maxBytes, controller: new AbortController(), waiters: new Set(), started: false, settled: false, written: false })
function attach(running: Running, waiter: Waiter): void { waiter.running = running; running.waiters.add(waiter) }

function drop(running: Running, waiter: Waiter, error: unknown): void {
  if (waiter.done) return
  waiter.done = true
  running.waiters.delete(waiter)
  waiter.signal.removeEventListener('abort', waiter.abort)
  waiter.reject(error)
  // No one waits any more: the request itself stops.
  if (!running.waiters.size && !running.settled) running.controller.abort(new Error('Download no longer wanted'))
}

function launch(table: Map<string, Running>, key: string, running: Running, start: Start): void {
  running.started = true
  const gone = (): Error => new Error('Download no longer wanted')
  // A waiter whose own target changed leaves; the download goes on while anyone is left.
  const check = (): void => {
    for (const waiter of [...running.waiters]) { try { waiter.current() } catch (error) { drop(running, waiter, error) } }
    if (!running.waiters.size) throw gone()
  }
  const progress: DownloadProgress = (loaded, total) => {
    for (const waiter of [...running.waiters]) { try { waiter.progress(loaded, total) } catch (error) { drop(running, waiter, error) } }
    if (!running.waiters.size) throw gone()
  }
  void Promise.resolve().then(() => start(running.controller.signal, check, progress)).then(bytes => {
    running.settled = true
    for (const waiter of [...running.waiters]) {
      if (waiter.limit.over(bytes.length)) { drop(running, waiter, waiter.limit.error()); continue }
      const copy = Buffer.from(bytes)
      sources.set(copy, running)
      waiter.done = true
      running.waiters.delete(waiter)
      waiter.signal.removeEventListener('abort', waiter.abort)
      waiter.resolve(copy)
    }
    bytes.fill(0)
  }, error => {
    running.settled = true
    // A download bounded by a smaller limit failed: an ask with a larger one does not take its failure, it asks itself.
    const larger = [...running.waiters].filter(waiter => waiter.limit.maxBytes > running.maxBytes)
    for (const waiter of [...running.waiters]) if (!larger.includes(waiter)) drop(running, waiter, error)
    if (!larger.length) return
    const widest = larger.reduce((a, b) => b.limit.maxBytes > a.limit.maxBytes ? b : a)
    const next = fresh(widest.limit.maxBytes)
    for (const waiter of larger) { running.waiters.delete(waiter); attach(next, waiter) }
    if (!table.get(key) || table.get(key) === running) table.set(key, next)
    launch(table, key, next, widest.start)
  }).finally(() => { if (table.get(key) === running) table.delete(key) })
}

// B371 2판: whether this object is being downloaded right now (a story preloaded whole) — a viewer then waits for it
// instead of asking for its ranges as well.
export function downloading(account: object, key: string): boolean {
  const running = tables.get(account)?.get(key)
  return Boolean(running && !running.settled && !running.controller.signal.aborted)
}

// The disk cache keeps a downloaded object once, however many callers were given a copy of it.
export function writeOnce(cache: { write(path: string, bytes: Buffer, type?: MediaCacheType): void } | null | undefined, path: string, bytes: Buffer, type?: MediaCacheType): void {
  const running = sources.get(bytes)
  if (running) {
    if (running.written) return
    running.written = true
  }
  cache?.write(path, bytes, type)
}
