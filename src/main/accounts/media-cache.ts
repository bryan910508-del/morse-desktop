import { createHash } from 'node:crypto'
import type { MediaCacheCommand } from '../storage/media-cache-table'
import { maxMediaEntryBytes } from '../storage/media-cache-table'
import { cacheAgeMs, type CacheLimits } from '../../shared/cache-limits'
import type { MediaCacheType } from '../../shared/cache-types'
import { roomOfPlace } from '../media/storage-place'

// before: only what was last used up to then, in ms (the chat has newer messages); null: all of it.
export interface ForgottenRoom { chatId: string; before: number | null }
type Store = <T>(command: MediaCacheCommand) => Promise<T>

// FileLoader::tryLoadLocal(): before a request goes out, the loader asks the account's cache for the object, and a hit
// finishes the load without touching the network. Here every picture, video and file of a chat or a channel post is
// looked up by the object it is (its storage path) and written back after it has been fetched, so opening the same
// media again — after scrolling, after reopening the window, after a restart — draws it at once.
export class MediaCache {
  private closed = false
  // P1 (Phase1 12-05): the store is the account's delivery pump, which a session builds after its loaders; a call made before
  // it exists is a refused promise here, never a throw at the caller (every caller only .catch()es).
  private readonly store: Store
  constructor(store: Store) { this.store = <T>(command: MediaCacheCommand): Promise<T> => Promise.resolve().then(() => store<T>(command)) }

  static key(path: string): string { return createHash('sha256').update(path).digest('hex') }

  // #1182: the chat an object is of, as unreadable here as its path is.
  static room(chatId: string): string { return createHash('sha256').update(`room/${chatId}`).digest('hex') }

  async read(path: string, maxBytes = maxMediaEntryBytes): Promise<Buffer | null> {
    if (this.closed || !path) return null
    try {
      const data = await this.store<Uint8Array | null>({ kind: 'media-cache-read', key: MediaCache.key(path) })
      if (!data || this.closed || !data.byteLength || data.byteLength > maxBytes) return null
      return Buffer.from(data.buffer, data.byteOffset, data.byteLength)
    } catch { return null }
  }
  async has(path: string): Promise<boolean> {
    if (this.closed || !path) return false
    return this.store<boolean>({ kind: 'media-cache-has', key: MediaCache.key(path) }).catch(() => false)
  }
  // #161 stage 2: with the object's type (rows without one are «other»).
  write(path: string, bytes: Buffer, type: MediaCacheType = 'other'): void {
    if (this.closed || !path || !bytes.length || bytes.length > maxMediaEntryBytes) return
    const room = roomOfPlace(path)
    void this.store({ kind: 'media-cache-write', key: MediaCache.key(path), data: new Uint8Array(bytes), type, ...(room ? { room: MediaCache.room(room) } : {}) }).catch(() => {})
  }
  // B371: remove these entries (a streamed video's slices); nothing else.
  delete(paths: string[]): void {
    if (this.closed || !paths.length) return
    void this.store({ kind: 'media-cache-delete', keys: paths.slice(0, 256).map(path => MediaCache.key(path)) }).catch(() => {})
  }
  // #1182: everything kept of these chats, whose history went: a chat had back asks the server for it again.
  forgetRooms(rooms: readonly ForgottenRoom[]): void {
    for (let at = 0; !this.closed && at < rooms.length; at += 256) void this.store({ kind: 'media-cache-forget-rooms', rooms: rooms.slice(at, at + 256).map(({ chatId, before }) => ({ room: MediaCache.room(chatId), before })) }).catch(() => {})
  }
  // #161: the person's size and time for this cache (contracts/cache-limits.md), applied at once.
  limits(limits: CacheLimits): void {
    if (this.closed) return
    void this.store({ kind: 'media-cache-limits', bytes: limits.bytes, age: cacheAgeMs(limits) }).catch(() => {})
  }
  usage(): Promise<number> { return this.closed ? Promise.resolve(0) : this.store<number>({ kind: 'media-cache-usage' }).catch(() => 0) }
  usageByType(): Promise<Partial<Record<MediaCacheType, number>>> { return this.closed ? Promise.resolve({}) : this.store<Partial<Record<MediaCacheType, number>>>({ kind: 'media-cache-usage-types' }).catch(() => ({})) }
  async clearType(type: MediaCacheType): Promise<void> {
    if (this.closed) return
    await this.store({ kind: 'media-cache-clear-type', type }).catch(() => {})
  }
  async clear(): Promise<void> {
    if (this.closed) return
    await this.store({ kind: 'media-cache-clear' }).catch(() => {})
  }
  close(): void { this.closed = true }
}

// Loaders receive an account's credentials; the account's cache is found through them, as every loader reaches
// Main::Account::cache() through its session.
const caches = new WeakMap<object, MediaCache>()
export function registerMediaCache(credentials: object, cache: MediaCache): void { caches.set(credentials, cache) }
export function mediaCacheFor(credentials: object): MediaCache | null { return caches.get(credentials) ?? null }
