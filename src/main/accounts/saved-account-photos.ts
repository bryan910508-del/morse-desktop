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

// null: the file has no photo of this account. 'failed': the file could not be read now — held by the Morse that is still
// closing after an update, or not open to this one — so nothing is known yet (#505). The wait for it is short: main draws.
function readOwnPhoto(file: string, key: string, uid: string): Kept | null | 'failed' {
  let db: Database.Database | null = null
  try {
    if (!existsSync(file) || isPlainDatabase(file)) return null
    db = new Database(file, { fileMustExist: true, timeout: 100 })
    db.pragma(`key = "${rawKey(key)}"`)
    const owner = db.prepare('SELECT raw FROM userpic_owners WHERE owner=?').get(`user:${uid}`) as { raw: string } | undefined
    if (!owner?.raw) return null
    const row = db.prepare('SELECT mime, data FROM userpics WHERE key=?').get(UserpicCache.key(owner.raw)) as { mime: string; data: Buffer } | undefined
    if (!row || !mimes.has(row.mime) || !row.data?.length || row.data.length > maxUserpicBytes) return null
    return { token: photoToken('saved-account', owner.raw), bytes: Buffer.from(row.data), mime: row.mime }
  } catch { return 'failed' }
  finally { try { db?.close() } catch { /* Nothing was written. */ } }
}

// #505: how long «nothing to show» stands before the file is read again (it was busy, or not written yet).
const readAgainAfter = 5000, readsAgain = 6

export class SavedAccountPhotos {
  // uid → what was read, once until the account is connected again.
  private kept = new Map<string, Kept>()
  private missing = new Map<string, number>()
  private failures = new Map<string, number>()
  private timer: ReturnType<typeof setTimeout> | null = null
  constructor(private readonly directory: string, private readonly key: () => string | null, private readonly again: () => void = () => {}) {}
  // A read that failed is asked for again by itself, a few times: nothing else may change on the start screen meanwhile.
  private later(uid: string): void {
    const failed = (this.failures.get(uid) ?? 0) + 1
    this.failures.set(uid, failed)
    if (failed > readsAgain || this.timer) return
    this.timer = setTimeout(() => { this.timer = null; this.missing.clear(); this.again() }, readAgainAfter)
    this.timer.unref?.()
  }
  url(uid: string): string | null {
    if (!/^[A-Za-z0-9]{1,128}$/.test(uid)) return null
    let kept = this.kept.get(uid) ?? null
    if (!kept) {
      const key = this.key(), at = Date.now(), missed = this.missing.get(uid)
      if (!key || (missed !== undefined && at >= missed && at - missed < readAgainAfter)) return null
      const read = readOwnPhoto(join(this.directory, uid, 'userpics.sqlite'), key, uid)
      if (!read || read === 'failed') { this.missing.set(uid, at); if (read) this.later(uid); return null }
      kept = read; this.missing.delete(uid); this.failures.delete(uid); this.kept.set(uid, kept)
    }
    return userpicURL(kept.token)
  }
  // A connected account shows its session's photo; what was read is let go, to be read afresh once it is not.
  drop(uid: string): void { this.kept.delete(uid); this.missing.delete(uid); this.failures.delete(uid) }
  response(token: string, request: Request): Response {
    if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 403 })
    for (const kept of this.kept.values()) if (kept.token === token) {
      return new Response(request.method === 'HEAD' ? null : new Uint8Array(kept.bytes), { headers: {
        'Content-Type': kept.mime, 'Content-Length': String(kept.bytes.length), 'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox"
      } })
    }
    return new Response(null, { status: 403 })
  }
}
