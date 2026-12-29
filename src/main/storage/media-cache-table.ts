// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 7.2.8, 272f6f5c),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import type Database from 'better-sqlite3-multiple-ciphers'
import { chmodSync, existsSync, rmSync } from 'node:fs'
import { openEncryptedDatabase } from './encrypted-database'
import { maxReceivedMediaBytes } from '../../shared/media-limits'
import { isMediaCacheType, type MediaCacheType } from '../../shared/cache-types'

// The account's file cache (tdesktop Main::Account::cachePath / cacheSettings, Storage::Cache::Database). A picture,
// video or file already fetched is kept here, sealed with the same local key, so opening it again draws it without
// asking the server: FileLoader::start() calls tryLoadLocal() first and finishes there on a hit. The defaults are the
// ones Telegram ships (Settings: totalSizeLimit 1 GB, totalTimeLimit one month, clearOnWrongKey), and the file holds
// only copies of objects the server already sent to this account.
export type MediaCacheCommand =
  | { kind: 'media-cache-read'; key: string }
  | { kind: 'media-cache-has'; key: string }
  | { kind: 'media-cache-write'; key: string; data: Uint8Array; type?: MediaCacheType; room?: string }
  | { kind: 'media-cache-usage' }
  | { kind: 'media-cache-clear' }
  // B371: a streamed video's kept slices, once they are stale or the whole file is kept.
  | { kind: 'media-cache-delete'; keys: string[] }
  // #1182: every object of these chats.
  | { kind: 'media-cache-forget-rooms'; rooms: { room: string; before: number | null }[] }
  // #161: the person's size and time (contracts/cache-limits.md), applied at once as tdesktop's applyLimits.
  | { kind: 'media-cache-limits'; bytes: number; age: number }
  // #161 stage 2: the bytes kept of each type, and one type cleared alone (tdesktop settings_local_storage.cpp:1911-1918).
  | { kind: 'media-cache-usage-types' }
  | { kind: 'media-cache-clear-type'; type: MediaCacheType }

export const maxMediaCacheBytes = 1024 * 1024 * 1024
export const maxMediaCacheEntries = 20000
const usedAgainMs = 10 * 60 * 1000
export const maxMediaCacheAge = 31 * 24 * 60 * 60 * 1000
// B308: a received video of up to 200 MiB is kept like any other (shared/media-limits.ts).
export const maxMediaEntryBytes = maxReceivedMediaBytes

const validKey = (key: unknown): string => {
  if (typeof key !== 'string' || !/^[a-f0-9]{64}$/.test(key)) throw new Error('Invalid media cache key')
  return key
}

export class MediaCacheStore {
  private db: Database.Database | null = null
  constructor(private readonly file: string, private readonly key: string, private readonly now: () => number = Date.now,
    private limits = { bytes: maxMediaCacheBytes, entries: maxMediaCacheEntries, age: maxMediaCacheAge }) {}

  private open(): Database.Database {
    if (this.db) return this.db
    let db: Database.Database
    try { db = this.prepare() }
    catch {
      // clearOnWrongKey: a cache that cannot be opened holds nothing that cannot be fetched again.
      for (const part of [this.file, `${this.file}-wal`, `${this.file}-shm`]) if (existsSync(part)) rmSync(part, { force: true })
      db = this.prepare()
    }
    this.db = db
    return db
  }
  private prepare(): Database.Database {
    const db = openEncryptedDatabase(this.file, this.key)
    try {
      chmodSync(this.file, 0o600)
      db.pragma('journal_mode = WAL'); db.pragma('synchronous = NORMAL'); db.pragma('busy_timeout = 5000')
      db.exec(`CREATE TABLE IF NOT EXISTS media_files (key TEXT PRIMARY KEY, data BLOB NOT NULL, size INTEGER NOT NULL, used_at INTEGER NOT NULL)`)
      // #161 stage 2: each object's type; rows from before it are «other».
      if (!(db.pragma('table_info(media_files)') as { name: string }[]).some(column => column.name === 'type')) db.exec("ALTER TABLE media_files ADD COLUMN type TEXT NOT NULL DEFAULT 'other'")
      // #1182: the chat it is of; rows from before it say none, and leave as any does, unused for the cache's time.
      if (!(db.pragma('table_info(media_files)') as { name: string }[]).some(column => column.name === 'room')) db.exec('ALTER TABLE media_files ADD COLUMN room TEXT')
      db.exec('CREATE INDEX IF NOT EXISTS media_files_room ON media_files(room) WHERE room IS NOT NULL')
      // #1211: a row's size, time and type stand after its bytes, and SQLite reaches them only through every page of them: each write added the sizes up,
      // reading the whole cache — 3 to 4 seconds a picture with 800 MB kept, in the thread that sends messages too. One index
      // answers them all; making it reads the cache once, as each write did.
      db.exec('CREATE INDEX IF NOT EXISTS media_files_kept ON media_files(used_at, key, size, type); DROP INDEX IF EXISTS media_files_used')
      return db
    } catch (error) { db.close(); throw error }
  }

  execute(command: MediaCacheCommand): unknown {
    const db = this.open()
    switch (command.kind) {
      case 'media-cache-read': {
        const key = validKey(command.key), stale = this.now() - this.limits.age
        const row = db.prepare('SELECT data, used_at FROM media_files WHERE key=?').get(key) as { data: Buffer; used_at: number } | undefined
        if (!row) return null
        // totalTimeLimit: an entry older than a month is treated as absent and removed.
        if (row.used_at < stale) { db.prepare('DELETE FROM media_files WHERE key=?').run(key); return null }
        // The whole row is read again to change its time: for a large one, once in ten minutes is enough to say what was used last.
        if (row.data.length < 1024 * 1024 || this.now() - row.used_at > usedAgainMs) db.prepare('UPDATE media_files SET used_at=? WHERE key=?').run(this.now(), key)
        return new Uint8Array(row.data)
      }
      // F2: a file's bubble asks whether it is here without the bytes coming over (tdesktop DocumentMedia::loaded).
      case 'media-cache-has': {
        const row = db.prepare('SELECT used_at FROM media_files INDEXED BY media_files_kept WHERE key=?').get(validKey(command.key)) as { used_at: number } | undefined
        return Boolean(row && row.used_at >= this.now() - this.limits.age)
      }
      case 'media-cache-write': {
        const key = validKey(command.key), data = Buffer.from(command.data)
        if (!data.length || data.length > maxMediaEntryBytes) throw new Error('Invalid media cache entry')
        db.transaction(() => {
          db.prepare('INSERT OR REPLACE INTO media_files(key,data,size,used_at,type,room) VALUES(?,?,?,?,?,?)').run(key, data, data.length, this.now(), isMediaCacheType(command.type) ? command.type : 'other', command.room === undefined ? null : validKey(command.room))
          this.evict(db)
        })()
        return null
      }
      case 'media-cache-usage':
        return (db.prepare('SELECT COALESCE(SUM(size),0) AS bytes FROM media_files').get() as { bytes: number }).bytes
      case 'media-cache-clear':
        this.clear(); return null
      case 'media-cache-usage-types':
        return Object.fromEntries((db.prepare('SELECT type, SUM(size) AS bytes FROM media_files GROUP BY type').all() as { type: string; bytes: number }[]).filter(row => row.bytes > 0).map(row => [row.type, row.bytes]))
      case 'media-cache-clear-type':
        if (!isMediaCacheType(command.type)) throw new Error('Invalid media cache type')
        db.prepare('DELETE FROM media_files WHERE rowid IN (SELECT rowid FROM media_files INDEXED BY media_files_kept WHERE type=?)').run(command.type); return null
      case 'media-cache-limits': {
        // #161 (settings_local_storage.cpp applyLimits :2093-): smaller or shorter takes effect now — what no longer fits or
        // has gone unused too long leaves at once, not at the next write.
        if (!Number.isSafeInteger(command.bytes) || command.bytes <= 0 || !Number.isSafeInteger(command.age) || command.age <= 0) throw new Error('Invalid media cache limits')
        this.limits = { ...this.limits, bytes: command.bytes, age: command.age }
        db.transaction(() => this.evict(db))()
        return null
      }
      case 'media-cache-delete': {
        if (!Array.isArray(command.keys) || command.keys.length > 256) throw new Error('Invalid media cache keys')
        const remove = db.prepare('DELETE FROM media_files WHERE key=?')
        db.transaction(() => { for (const key of command.keys) remove.run(validKey(key)) })()
        return null
      }
      case 'media-cache-forget-rooms': {
        if (!Array.isArray(command.rooms) || command.rooms.length > 256) throw new Error('Invalid media cache rooms')
        const remove = db.prepare('DELETE FROM media_files WHERE room=? AND used_at<=?')
        db.transaction(() => { for (const { room, before } of command.rooms) remove.run(validKey(room), typeof before === 'number' && Number.isFinite(before) ? before : Number.MAX_SAFE_INTEGER) })()
        return null
      }
    }
  }
  private evict(db: Database.Database): void {
    db.prepare('DELETE FROM media_files WHERE used_at < ?').run(this.now() - this.limits.age)
    let { bytes, count } = db.prepare('SELECT COALESCE(SUM(size),0) AS bytes, COUNT(*) AS count FROM media_files').get() as { bytes: number; count: number }
    const oldest = db.prepare('SELECT key, size FROM media_files ORDER BY used_at, key LIMIT 64')
    const remove = db.prepare('DELETE FROM media_files WHERE key=?')
    while (bytes > this.limits.bytes || count > this.limits.entries) {
      const rows = oldest.all() as { key: string; size: number }[]
      if (!rows.length) break
      for (const row of rows) {
        if (bytes <= this.limits.bytes && count <= this.limits.entries) break
        remove.run(row.key); bytes -= row.size; count--
      }
    }
  }
  // Sign-out, a different account in the same folder, or «캐시 지우기». When the rows cannot be removed, the file goes.
  clear(): void {
    try {
      const db = this.open()
      db.exec('DELETE FROM media_files;')
      db.pragma('wal_checkpoint(TRUNCATE)'); db.exec('VACUUM')
    } catch {
      try { this.db?.close() } catch { /* Removed below. */ }
      this.db = null
      for (const part of [this.file, `${this.file}-wal`, `${this.file}-shm`]) rmSync(part, { force: true })
    }
  }
  close(): void {
    if (!this.db) return
    try { this.db.pragma('wal_checkpoint(TRUNCATE)') } catch { /* The file is a cache. */ }
    this.db.close(); this.db = null
  }
}
