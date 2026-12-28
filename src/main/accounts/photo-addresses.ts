// Backlog #170 C (reports/desktop/2026-12-02-plan-170c-desktop.md §2 · §3; server plan «C 다듬음» 22:4x): other people's
// pictures by the server's rule. profilePhotosFor({uids ≤ 100}) gives a signed URL for an hour to whoever may see the
// picture and '' to the rest — as Telegram's server never sends user.photo to whom the rule hides it (tdesktop
// settings_privacy_security.cpp:858-861). One of these per account: the loaders ask it by uid, the asks of one moment go
// in one call, and an answer is held until ten minutes before its URL ends. Off (the server's switch), on a failed call,
// or for this account's own picture, it answers null and the loader keeps the document's path, as before.
import { storageBucket } from '../media/media-document'
import { photoAnswers } from '../../shared/profile-photo'

export type PhotoAddress = { kind: 'signed'; url: string; path: string; version: string } | { kind: 'hidden' } | { kind: 'unknown' }
// unknown: the rule is in force but this person's answer is not to be had now — nothing new is drawn (bundle 0315 security
// pass P2: never the document's address once the rule has been read on).

// Bundle 0315 security pass P2: the switch as one shared read — kept a minute, a failure kept ten seconds as «unknown»
// (null), and asks made while one read is out wait for it (every avatar asked at once used to read it again).
export function sharedSwitch(read: () => Promise<boolean>, now: () => number = Date.now): () => Promise<boolean | null> {
  let kept: { value: boolean | null; until: number } | null = null, out: Promise<boolean | null> | null = null
  return () => {
    if (kept && now() < kept.until) return Promise.resolve(kept.value)
    out ??= read().then(value => { kept = { value, until: now() + 60_000 }; return value }, () => { kept = { value: null, until: now() + 10_000 }; return null })
      .finally(() => { out = null })
    return out
  }
}

const signingKeys = new Set(['X-Goog-Algorithm', 'X-Goog-Credential', 'X-Goog-Date', 'X-Goog-Expires', 'X-Goog-SignedHeaders', 'X-Goog-Signature'])
// A V4 signed URL of this person's own picture in our bucket — https://storage.googleapis.com/<bucket>/profile_photos/<uid>/<file>
// with the signing query and nothing else (no response-* override, no generation). Anything else is not drawn.
export function signedPhotoPath(raw: string, uid: string): string | null {
  try {
    const url = new URL(raw)
    if (url.protocol !== 'https:' || url.hostname !== 'storage.googleapis.com' || url.port || url.username || url.password || url.hash) return null
    const keys = [...url.searchParams.keys()]
    if (keys.length !== signingKeys.size || new Set(keys).size !== keys.length || keys.some(key => !signingKeys.has(key) || !url.searchParams.get(key))) return null
    const prefix = `/${storageBucket}/`
    if (!url.pathname.startsWith(prefix)) return null
    const parts = url.pathname.slice(prefix.length).split('/').map(part => decodeURIComponent(part)), path = parts.join('/')
    return path.length <= 1024 && parts.length === 3 && parts[0] === 'profile_photos' && parts[1] === uid &&
      parts.every(part => part && part !== '.' && part !== '..' && !/[\x00-\x1f\x7f\\/]/.test(part)) ? path : null
  } catch { return null }
}

const batchMax = 100
const keepBefore = 10 * 60_000
const signedLife = 60 * 60_000
const gatherMs = 30
const heldMax = 5000
interface Held { address: PhotoAddress; until: number }

// Review 12-03 15:3x ★2 (reports/desktop/2026-12-03-0315-parity.md §0-2): whether the switch was last read on, kept in the
// account's own store across restarts (Android AccountPhotoVisibility · iOS UserDefaults) — a run whose first reads fail
// then keeps the rule on instead of drawing the document's address.
export interface SwitchMemory { read(): Promise<boolean>; write(on: boolean): void }
export class PhotoAddresses {
  private held = new Map<string, Held>()
  private waiting = new Map<string, ((value: PhotoAddress | null) => void)[]>()
  private timer: ReturnType<typeof setTimeout> | null = null
  private closed = false
  // The switch as last read: undefined until the first ask. Once read on it stays on until read off — a read that fails
  // or the screen lock (null) never turns the rule off (bundle 0315 security pass P2).
  private lastOn: boolean | undefined
  constructor(readonly accountUid: string, private readonly call: (uids: string[]) => Promise<unknown>, private readonly on: () => Promise<boolean | null>,
    private readonly now: () => number = Date.now, private readonly memory?: SwitchMemory,
    // Backlog #275: each answer as it comes, kept on this device so a start draws before the rule is asked again.
    private readonly keep?: (uid: string, address: PhotoAddress) => void) {}
  private remembered: Promise<boolean> | null = null

  async get(uid: string): Promise<PhotoAddress | null> {
    if (this.closed || uid === this.accountUid) return null
    const state = await this.on().catch(() => null)
    if (this.closed) return null
    if (state === false) { if (this.lastOn !== false) this.memory?.write(false); this.lastOn = false; return null }
    if (state === true) { if (this.lastOn !== true) this.memory?.write(true); this.lastOn = true }
    // Not read yet in this run: what the account's store kept from the last.
    if (this.lastOn === undefined && this.memory) {
      this.remembered ??= this.memory.read().catch(() => false)
      const on = await this.remembered
      if (this.closed) return null
      if (on && this.lastOn === undefined) this.lastOn = true
    }
    // Never read on, here or before: the document's address, as before the rule.
    if (this.lastOn !== true) return null
    const held = this.held.get(uid)
    if (held && this.now() < held.until) return held.address
    // The switch not readable now: the answer held, however old, else nothing new.
    if (state === null) return held ? held.address : { kind: 'unknown' }
    return new Promise(resolve => {
      const list = this.waiting.get(uid)
      if (list) list.push(resolve); else this.waiting.set(uid, [resolve])
      this.timer ??= setTimeout(() => { this.timer = null; this.flush() }, gatherMs)
    })
  }
  // For a loader drawing in the same frame: the answer held now, without asking — 'off' when the document's address is
  // the picture (switch off, mine, closed), 'unknown' when the server must be asked first.
  peek(uid: string): PhotoAddress | 'off' | 'unknown' {
    if (this.closed || uid === this.accountUid || this.lastOn === false) return 'off'
    if (this.lastOn === undefined) return 'unknown'
    const held = this.held.get(uid)
    return held && this.now() < held.until ? held.address : 'unknown'
  }
  // The URL was refused (it ended early, or the rule changed): the next ask goes to the server.
  forget(uid: string): void { this.held.delete(uid) }
  close(): void {
    this.closed = true
    if (this.timer) clearTimeout(this.timer)
    this.timer = null; this.held.clear()
    for (const list of this.waiting.values()) for (const resolve of list) resolve(null)
    this.waiting.clear()
  }

  private flush(): void {
    const uids = [...this.waiting.keys()]
    for (let index = 0; index < uids.length; index += batchMax) void this.ask(uids.slice(index, index + batchMax))
  }
  private async ask(uids: string[]): Promise<void> {
    const resolvers = uids.map(uid => { const list = this.waiting.get(uid) ?? []; this.waiting.delete(uid); return list })
    let answers: Map<string, PhotoAddress> | null = null
    try {
      const rows = photoAnswers(await this.call(uids), uids), now = this.now()
      answers = new Map()
      for (const row of rows) {
        const path = row.url ? signedPhotoPath(row.url, row.uid) : null
        const address: PhotoAddress = path ? { kind: 'signed', url: row.url, path, version: row.version } : { kind: 'hidden' }
        answers.set(row.uid, address)
        if (this.closed) continue
        try { this.keep?.(row.uid, address) } catch { /* Kept only to draw sooner. */ }
        this.held.delete(row.uid)
        this.held.set(row.uid, { address, until: Math.min(row.expiresAt, now + signedLife) - keepBefore })
        while (this.held.size > heldMax) this.held.delete(this.held.keys().next().value!)
      }
    } catch { answers = null }
    // No answer, or this person left out of it: what was held for them, else unknown — never the document's address.
    uids.forEach((uid, index) => {
      const value: PhotoAddress | null = this.closed ? null : answers?.get(uid) ?? this.held.get(uid)?.address ?? { kind: 'unknown' }
      for (const resolve of resolvers[index]!) resolve(value)
    })
  }
}

// The loaders receive an account's credentials; its addresses are found through them (as userpicCacheFor).
const registry = new WeakMap<object, PhotoAddresses>()
export function registerPhotoAddresses(credentials: object, addresses: PhotoAddresses): void { registry.set(credentials, addresses) }
export function photoAddressesFor(credentials: object): PhotoAddresses | null { return registry.get(credentials) ?? null }
