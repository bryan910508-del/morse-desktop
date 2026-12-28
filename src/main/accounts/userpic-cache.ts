import { createHash, createHmac, randomBytes } from 'node:crypto'
import type { UserpicCommand } from '../storage/userpic-cache-table'
import { maxUserpicBytes } from '../storage/userpic-cache-table'

// PeerData::userpicCloudImage is one picture that every list, box and profile paints. Here every surface that shows the
// same picture names it by the same address for this run of the app, so the window draws the image it already has
// instead of fetching it again under a new name. The address says nothing outside this run.
const runSecret = randomBytes(32)
export function photoToken(scope: string, raw: string): string {
  return createHmac('sha256', runSecret).update(scope).update('\n').update(raw).digest('hex').slice(0, 48)
}
export const userpicRoute = '__userpic'
export const userpicURL = (token: string): string => `morse://app/${userpicRoute}/${token}`

type Store = <T>(command: UserpicCommand) => Promise<T>
export type UserpicOwner = `user:${string}` | `group:${string}` | `channel:${string}`

// One account's cache of pictures already fetched (Storage::Cache::Database) and, for each person, the picture the
// server last confirmed this account may see. A list row shows that picture at once and replaces or hides it when the
// server answers, as Telegram draws a cached userpic before its peer data is refreshed.
// Backlog #275: the server's picture rule (#170 C) as last answered for a person — where the picture is and which version,
// or hidden. What a start draws before the rule is asked again (Telegram keeps its peers' photo locations locally).
export type KeptPhotoRule = { path: string; version: string } | 'hidden'
export class UserpicCache {
  private owners = new Map<string, string>()
  private rules = new Map<string, KeptPhotoRule>()
  private names = new Map<string, string>()
  private loaded = false
  private loading: Promise<void> | null = null
  private closed = false
  constructor(private readonly store: Store) {}

  static key(raw: string): string { return createHash('sha256').update(raw).digest('hex') }

  load(): Promise<void> {
    this.loading ??= Promise.all([
      this.store<{ owner: string; raw: string }[]>({ kind: 'userpic-owners' }),
      this.store<{ uid: string; path: string | null; version: string | null; hidden: number }[]>({ kind: 'photo-rules' }).catch(() => []),
      this.store<{ uid: string; name: string }[]>({ kind: 'peer-names' }).catch(() => [])
    ]).then(([rows, rules, names]) => {
      if (this.closed) return
      // A confirmation made while the rows were read is newer than the stored one.
      for (const row of rows) if (!this.owners.has(row.owner)) this.owners.set(row.owner, row.raw)
      // So is an answer kept while the rules were read.
      for (const row of Array.isArray(rules) ? rules : []) {
        if (this.rules.has(row.uid)) continue
        if (row.hidden) this.rules.set(row.uid, 'hidden')
        else if (row.path && row.version !== null) this.rules.set(row.uid, { path: row.path, version: row.version })
      }
      for (const row of Array.isArray(names) ? names : []) if (!this.names.has(row.uid)) this.names.set(row.uid, row.name)
      this.loaded = true
    }).catch(() => { this.loaded = true })
    return this.loading
  }
  // Backlog #275: the rule's last answer for this person kept on this device, null when none (or not read yet).
  keptRule(uid: string): KeptPhotoRule | null { return this.loaded && !this.closed ? this.rules.get(uid) ?? null : null }
  // An answer of the rule as it comes (signed: its path and version; hidden); unknown changes nothing kept.
  keepRule(uid: string, address: { kind: 'signed'; path: string; version: string } | { kind: 'hidden' } | { kind: 'unknown' }): void {
    if (this.closed || address.kind === 'unknown') return
    const next: KeptPhotoRule = address.kind === 'hidden' ? 'hidden' : { path: address.path, version: address.version }
    const previous = this.rules.get(uid)
    if (previous === next || (previous && previous !== 'hidden' && next !== 'hidden' && previous.path === next.path && previous.version === next.version)) return
    this.rules.set(uid, next)
    void this.store({ kind: 'photo-rule', uid, rule: next }).catch(() => {})
  }
  // #908: the public name last read of this person, '' when none is kept (or not read yet) — and a name as it is read; null: gone.
  keptName(uid: string): string { return this.loaded && !this.closed ? this.names.get(uid) ?? '' : '' }
  keepName(uid: string, name: string | null): void {
    if (this.closed || !this.loaded) return
    const next = name || null
    if ((this.names.get(uid) ?? null) === next) return
    if (next) this.names.set(uid, next); else this.names.delete(uid)
    void this.store({ kind: 'peer-name', uid, name: next }).catch(() => {})
  }
  // The picture last confirmed for this person, or '' when none is known yet.
  known(owner: UserpicOwner): string { return this.loaded && !this.closed ? this.owners.get(owner) ?? '' : '' }
  confirm(owner: UserpicOwner, raw: string | null): void {
    if (this.closed || !this.loaded) return
    const next = raw || null
    if ((this.owners.get(owner) ?? null) === next) return
    if (next) this.owners.set(owner, next); else this.owners.delete(owner)
    void this.store({ kind: 'userpic-owner', owner, raw: next }).catch(() => {})
  }
  async read(raw: string, maxBytes = maxUserpicBytes): Promise<{ bytes: Buffer; mime: string } | null> {
    if (this.closed) return null
    try {
      const row = await this.store<{ mime: string; data: Uint8Array } | null>({ kind: 'userpic-read', key: UserpicCache.key(raw) })
      if (!row || this.closed || !row.data.byteLength || row.data.byteLength > maxBytes) return null
      return { bytes: Buffer.from(row.data.buffer, row.data.byteOffset, row.data.byteLength), mime: row.mime }
    } catch { return null }
  }
  write(raw: string, bytes: Buffer, mime: string): void {
    if (this.closed || !bytes.length || bytes.length > maxUserpicBytes) return
    void this.store({ kind: 'userpic-write', key: UserpicCache.key(raw), mime, data: new Uint8Array(bytes) }).catch(() => {})
  }
  // #505: a picture drawn from memory, which every account of the app shares, is kept in this account's file too — another
  // account may be the one that fetched it, and the start screen has only this file to draw from.
  async keep(raw: string, bytes: Buffer, mime: string): Promise<void> {
    if (this.closed || !bytes.length) return
    const copy = Buffer.from(bytes), stored = await this.read(raw)
    if (stored) stored.bytes.fill(0); else this.write(raw, copy, mime)
    copy.fill(0)
  }
  // Bundle 0315 security pass P2: a picture the server's rule now hides leaves the cache file.
  forget(raw: string): void {
    if (this.closed || !raw) return
    void this.store({ kind: 'userpic-forget', key: UserpicCache.key(raw) }).catch(() => {})
  }
  usage(): Promise<number> { return this.closed ? Promise.resolve(0) : this.store<number>({ kind: 'userpic-usage' }).catch(() => 0) }
  async clear(): Promise<void> {
    if (this.closed) return
    this.owners.clear(); this.rules.clear(); this.names.clear()
    await this.store({ kind: 'userpic-clear' }).catch(() => {})
  }
  close(): void { this.closed = true; this.owners.clear(); this.rules.clear(); this.names.clear() }
}

// Loaders receive an account's credentials; the account's cache is found through them.
const caches = new WeakMap<object, UserpicCache>()
export function registerUserpicCache(credentials: object, cache: UserpicCache): void { caches.set(credentials, cache) }
export function userpicCacheFor(credentials: object): UserpicCache | null { return caches.get(credentials) ?? null }
