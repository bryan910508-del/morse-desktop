// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 42f8a36d4),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import Database from 'better-sqlite3-multiple-ciphers'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { isPlainDatabase, rawKey } from '../storage/encrypted-database'
import { maxUserpicBytes } from '../storage/userpic-cache-table'
import { photoToken, UserpicCache, userpicURL } from './userpic-cache'

// Backlog #347: the start screen lists the saved accounts that are not connected, so they have no session to give their
// photo. tdesktop reads each account's own data — its userpic location among it — from local storage before the network
// (storage_account.cpp:3354-3376 readSelf ← main_account.cpp:196-198; written again on a photo change,
// main_session.cpp:205-215; the location, serialize_peer.cpp:161-162 · :223 · :450) and paints the userpic from the local
// cache. Morse's account cache file (userpics.sqlite, sealed with the local key) keeps the account's own photo address as
// its session last confirmed it («user:<uid>», self-profile.ts) and that picture's bytes; this reads only those two rows.
// The file is only read — never created, re-keyed or removed here — and «저장된 로그인 지우기» removes it with the
// account's folder (purgeStored).
const mimes = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp'])
type Kept = { token: string; bytes: Buffer; mime: string }

function readOwnPhoto(file: string, key: string, uid: string): Kept | null {
  if (!existsSync(file) || isPlainDatabase(file)) return null
  let db: Database.Database | null = null
  try {
    db = new Database(file, { fileMustExist: true })
    db.pragma(`key = "${rawKey(key)}"`)
    db.pragma('busy_timeout = 1000')
    const owner = db.prepare('SELECT raw FROM userpic_owners WHERE owner=?').get(`user:${uid}`) as { raw: string } | undefined
    if (!owner?.raw) return null
    const row = db.prepare('SELECT mime, data FROM userpics WHERE key=?').get(UserpicCache.key(owner.raw)) as { mime: string; data: Buffer } | undefined
    if (!row || !mimes.has(row.mime) || !row.data?.length || row.data.length > maxUserpicBytes) return null
    return { token: photoToken('saved-account', owner.raw), bytes: Buffer.from(row.data), mime: row.mime }
  } catch { return null }
  finally { try { db?.close() } catch { /* Nothing was written. */ } }
}

export class SavedAccountPhotos {
  // uid → what was read (null: nothing to show), read once until the account is connected again.
  private kept = new Map<string, Kept | null>()
  constructor(private readonly directory: string, private readonly key: () => string | null) {}
  url(uid: string): string | null {
    if (!/^[A-Za-z0-9]{1,128}$/.test(uid)) return null
    if (!this.kept.has(uid)) {
      const key = this.key()
      if (!key) return null
      this.kept.set(uid, readOwnPhoto(join(this.directory, uid, 'userpics.sqlite'), key, uid))
    }
    const kept = this.kept.get(uid)
    return kept ? userpicURL(kept.token) : null
  }
  // A connected account shows its session's photo; what was read is let go, to be read afresh once it is not.
  drop(uid: string): void { this.kept.delete(uid) }
  response(token: string, request: Request): Response {
    if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 403 })
    for (const kept of this.kept.values()) if (kept && kept.token === token) {
      return new Response(request.method === 'HEAD' ? null : new Uint8Array(kept.bytes), { headers: {
        'Content-Type': kept.mime, 'Content-Length': String(kept.bytes.length), 'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox"
      } })
    }
    return new Response(null, { status: 403 })
  }
}
