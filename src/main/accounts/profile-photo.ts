import { throughDrops } from '../network/picture-line'
import { interruptedStatus, RangeInterrupted } from '../network/range-retry'
import type { ProfileSnapshot } from '../../shared/profile'
import type { ReadCredentials } from '../network/firestore-rpc'
import { storageBucket } from '../media/media-document'
import { backgroundImageInfo } from '../../shared/background-photo-bytes'
import { photoAddressShape, recordAvatarStep } from '../platform/avatar-diagnostics'
import { tr } from '../../shared/i18n'
import { photoToken, userpicCacheFor, userpicURL, type KeptPhotoRule } from './userpic-cache'
import { forgetImage, forgetImages, rememberedImage, rememberImage } from './userpic-images'
import { morseFetch } from '../network/client-agent'
import { photoAddressesFor, type PhotoAddress } from './photo-addresses'
export { signedPhotoPath } from './photo-addresses'

const limit = 10 * 1024 * 1024
// Row photos use the storage upload ceiling (10 MB). iOS stores uncropped profile photos
// above one megapixel (e.g. 990x1485), so the row limit follows the stored pictures.
export const avatarDisplayLimits = { maxBytes: 10 * 1024 * 1024, maxPixels: 16 * 1024 * 1024 }
// key: what the picture is kept under (memory, cache file, window address) — the document's address as before, or, for
// a signed answer (#170 C), its path and version: a new URL each hour is not a new picture. signed: the URL to fetch as is.
interface Photo { raw: string; key: string; signed: string | null; token: string; abort: AbortController; bytes: Buffer | null; mime: string }
export const signedKey = (address: { path: string; version: string }): string => `photo:${address.path}#${address.version}`
class SignedRefused extends Error {}
export function clearProfilePhotoCache(): void { forgetImages() }
export function pathFor(raw: string, uid: string): string | null {
  try {
    let path: string
    if (raw.startsWith(`gs://${storageBucket}/`)) path = raw.slice(storageBucket.length + 6)
    else {
      const url = new URL(raw), prefix = `/v0/b/${storageBucket}/o/`
      if (url.protocol !== 'https:' || url.hostname !== 'firebasestorage.googleapis.com' || url.port || url.username || url.password || !url.pathname.startsWith(prefix)) return null
      path = decodeURIComponent(url.pathname.slice(prefix.length))
    }
    const parts = path.split('/')
    return path.length <= 1024 && parts.length === 3 && parts[0] === 'profile_photos' && parts[1] === uid &&
      parts.every(part => part && part !== '.' && part !== '..' && !/[\x00-\x1f\x7f\\]/.test(part)) ? path : null
  } catch { return null }
}
function imageType(bytes: Buffer): string {
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png'
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'image/jpeg'
  if (['GIF87a', 'GIF89a'].includes(bytes.subarray(0, 6).toString('ascii'))) return 'image/gif'
  if (bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp'
  throw new Error(tr('지원하지 않는 프로필 사진 형식입니다.'))
}
export class ProfilePhoto {
  private selected: Photo | null = null
  private value: ProfileSnapshot['photo'] = { url: null, status: 'none', message: '' }
  constructor(private readonly uid: string, private readonly auth: ReadCredentials, private readonly changed: () => void,
    private readonly route: '__profile-photo' | '__contact-photo' | '__direct-avatar' | '__contact-avatar' | '__channel-person' = '__profile-photo',
    private readonly display?: { maxBytes: number; maxPixels: number; validate(): void },
    // gate (bundle 0315 security pass P2): the server's rule only says whether this person may be seen — the photo album
    // shows older pictures by their own address; address (the rest): the current picture is the server's signed one.
    private readonly rule: 'address' | 'gate' = 'address') {}
  private hidden = false
  private note(step: string, detail = ''): void {
    if (this.route === '__direct-avatar' || this.route === '__contact-avatar') recordAvatarStep(this.route === '__contact-avatar' ? 'contacts' : 'dialogs', this.uid, step, detail)
  }
  // The server's rule hid this person at the last select.
  get hiddenByRule(): boolean { return this.hidden }
  // B590 · #275: what the drawn picture is kept under (memory, cache file) — the document's address or, by the rule's
  // answer, its path and version — so the unlock puts it back where the rows look for it. '' when nothing is drawn.
  get drawnKey(): string { return this.value.status === 'ready' && this.selected?.bytes ? this.selected.key : '' }
  get snapshot(): ProfileSnapshot['photo'] {
    try { this.display?.validate(); return { ...this.value } }
    catch { return { url: null, status: 'none', message: '' } }
  }
  clear(): void {
    const old = this.selected; this.selected = null; old?.abort.abort(); old?.bytes?.fill(0)
    this.value = { url: null, status: 'none', message: '' }
  }
  // #170 C: while the server's switch is on, another person's picture is drawn only from profilePhotosFor's answer —
  // hidden there, none; a signed URL, fetched as it is. Off, failed or mine: the document's address, as before.
  async select(raw: string, again = false): Promise<void> {
    this.display?.validate()
    if (this.selected?.raw === raw && !again) return
    this.clear(); this.hidden = false
    if (!raw) return
    const path = pathFor(raw, this.uid)
    if (!path) { this.note('unsupported-photo-address', photoAddressShape(raw, this.uid)); this.value = { url: null, status: 'error', message: tr('이 프로필 사진을 Desktop에서 열 수 없습니다.') }; return }
    if (!again && this.attach(raw)) {
      // #505, under #170 C: attach draws nothing the server's rule hides, and what it drew is kept under its own key (a signed
      // answer's path and version, or the document's address).
      const held = this.selected as Photo | null
      if (held?.bytes) void userpicCacheFor(this.auth)?.keep(held.key, held.bytes, held.mime)
      this.changed(); return
    }
    const owner: Photo = { raw, key: raw, signed: null, token: photoToken('picture', raw), abort: new AbortController(), bytes: null, mime: '' }
    this.selected = owner
    this.value = { url: null, status: 'loading', message: '' }
    // Backlog #275 (contracts/profile-photo-rule-cache.md): the rule's last answer kept on this device draws from the
    // cache file before the rule is asked again, as tdesktop reads its cache before the network (tryLoadLocal,
    // file_download.cpp:250-251 · :318-330). A person never answered, or answered hidden, waits for the rule as before.
    const kept = await this.keptRule()
    if (this.selected !== owner || owner.abort.signal.aborted) return
    const early = kept && kept !== 'hidden' ? await this.drawKept(owner, signedKey(kept)) : false
    if (this.selected !== owner || owner.abort.signal.aborted) return
    const address = await photoAddressesFor(this.auth)?.get(this.uid)
    if (this.selected !== owner || owner.abort.signal.aborted) return
    // Bundle 0315 security pass P2: hidden — what this device kept of the person under the document's address goes too
    // (memory, cache file, the last confirmed picture), so no other way draws it; unknown — nothing new is drawn.
    if (address?.kind === 'hidden') { owner.bytes?.fill(0); owner.bytes = null; this.hidden = true; this.forgetKept(raw, kept); this.note('photo-hidden'); this.selected = null; this.value = { url: null, status: 'none', message: '' }; this.changed(); return }
    // Not to be had now: what the kept answer drew stands, as a held answer would.
    if (address?.kind === 'unknown' && early) return
    if (address?.kind === 'unknown') { this.note('photo-rule-unknown'); this.selected = null; this.value = { url: null, status: 'none', message: '' }; this.changed(); return }
    if (address?.kind === 'signed' && this.rule === 'address') {
      // The same picture as the kept answer: it stays as drawn.
      if (early && signedKey(address) === owner.key) { owner.signed = address.url; return }
      owner.key = signedKey(address); owner.signed = address.url; owner.token = photoToken('picture', owner.key)
    } else if (early) { owner.key = raw; owner.signed = null; owner.token = photoToken('picture', raw) }
    // Another picture now (or the rule read off): the kept one goes and the answer's is drawn as any select draws.
    if (early) { owner.bytes?.fill(0); owner.bytes = null; this.value = { url: null, status: 'loading', message: '' }; this.changed() }
    // Storage::Cache: a picture fetched before this start comes from the account's cache file.
    const cache = userpicCacheFor(this.auth), stored = await cache?.read(owner.key, this.display?.maxBytes ?? limit)
    if (this.selected !== owner || owner.abort.signal.aborted) { stored?.bytes.fill(0); return }
    if (stored) {
      try { this.display?.validate() } catch { stored.bytes.fill(0); return }
      try {
        this.accept(owner, stored.bytes)
        this.note('photo-ready-cached')
        this.value = { url: userpicURL(owner.token), status: 'ready', message: '' }; this.changed()
        return
      } catch { owner.bytes = null; stored.bytes.fill(0) }
    }
    await (this.display ? throughDrops(() => this.download(owner, path), AbortSignal.any([owner.abort.signal, this.auth.signal]), () => { this.display?.validate(); if (this.selected !== owner) throw new Error('Profile changed') }) : this.download(owner, path)).catch(error => {
      if (this.selected !== owner || owner.abort.signal.aborted) return
      // A signed URL refused (ended early, or the rule changed): asked once more, then as any failure.
      if (error instanceof SignedRefused && !again) { photoAddressesFor(this.auth)?.forget(this.uid); void this.select(raw, true); return }
      this.note('download-failed', error instanceof Error ? error.message : 'unknown')
      owner.bytes?.fill(0); owner.bytes = null
      this.value = { url: null, status: 'error', message: tr('프로필 사진을 불러오지 못했습니다. 프로필을 새로고침해 주세요.') }; this.changed()
    })
  }
  // A picture already in memory is drawn in the same frame, without waiting for a read: Dialogs::Row paints the view
  // it holds. Returns false when this picture is not held, or is too large for this surface — or, while the server's rule
  // is asked (#170 C), when its answer is not held yet or hides the picture.
  attach(raw: string): boolean {
    try { this.display?.validate() } catch { return false }
    if (this.selected?.raw === raw && this.value.status === 'ready') return true
    if (!raw) return false
    const rule: PhotoAddress | 'off' | 'unknown' = photoAddressesFor(this.auth)?.peek(this.uid) ?? 'off'
    let key = raw, url: string | null = null, kept: KeptPhotoRule | null = null
    if (rule === 'unknown') {
      // #275: not answered in this run — the answer kept from the last draws, and the rule is asked behind it.
      kept = this.rule === 'address' ? userpicCacheFor(this.auth)?.keptRule(this.uid) ?? null : null
      if (!kept || kept === 'hidden') return false
      key = signedKey(kept)
    } else if (rule !== 'off') {
      if (rule.kind !== 'signed') return false
      if (this.rule === 'address') { key = signedKey(rule); url = rule.url }
    }
    const held = rememberedImage(key, this.display ?? { maxBytes: limit, maxPixels: Number.POSITIVE_INFINITY })
    if (!held) return false
    this.clear()
    const owner: Photo = { raw, key, signed: url, token: photoToken('picture', key), abort: new AbortController(), bytes: held.bytes, mime: held.mime }
    this.selected = owner
    this.value = { url: userpicURL(owner.token), status: 'ready', message: '' }
    if (kept) void this.confirmKept(owner, kept)
    return true
  }
  // #275: a picture drawn by the kept answer is checked against the rule's answer — hidden takes it away (and its cache
  // file), another picture or the rule read off draws again; not to be had now leaves it.
  private async confirmKept(owner: Photo, kept: KeptPhotoRule): Promise<void> {
    const address = await photoAddressesFor(this.auth)?.get(this.uid).catch(() => null)
    if (this.selected !== owner || owner.abort.signal.aborted || address?.kind === 'unknown') return
    if (address?.kind === 'signed' && signedKey(address) === owner.key) { owner.signed = address.url; return }
    if (address?.kind === 'hidden') {
      owner.bytes?.fill(0); owner.bytes = null; this.hidden = true; this.forgetKept(owner.raw, kept); this.note('photo-hidden')
      this.selected = null; this.value = { url: null, status: 'none', message: '' }; this.changed(); return
    }
    await this.select(owner.raw, true)
  }
  private async keptRule(): Promise<KeptPhotoRule | null> {
    if (this.rule !== 'address') return null
    const cache = userpicCacheFor(this.auth)
    if (!cache) return null
    await cache.load()
    return cache.keptRule(this.uid)
  }
  // #275: the kept answer's picture from memory or the cache file, drawn at once; false when it is not on this device.
  private async drawKept(owner: Photo, key: string): Promise<boolean> {
    const held = rememberedImage(key, this.display ?? { maxBytes: limit, maxPixels: Number.POSITIVE_INFINITY })
    const stored = held ?? await userpicCacheFor(this.auth)?.read(key, this.display?.maxBytes ?? limit)
    if (!stored) return false
    if (this.selected !== owner || owner.abort.signal.aborted) { stored.bytes.fill(0); return false }
    try { this.display?.validate() } catch { stored.bytes.fill(0); return false }
    const before = { key: owner.key, token: owner.token }
    owner.key = key; owner.token = photoToken('picture', key)
    try { this.accept(owner, stored.bytes) } catch { owner.bytes = null; stored.bytes.fill(0); owner.key = before.key; owner.token = before.token; return false }
    this.note('photo-ready-kept')
    this.value = { url: userpicURL(owner.token), status: 'ready', message: '' }; this.changed()
    return true
  }
  private forgetKept(raw: string, kept: KeptPhotoRule | null = null): void {
    forgetImage(raw)
    const cache = userpicCacheFor(this.auth)
    cache?.forget(raw); cache?.confirm(`user:${this.uid}`, null)
    // #275: and the picture the rule's last answer drew, under its path and version.
    if (kept && kept !== 'hidden') { forgetImage(signedKey(kept)); cache?.forget(signedKey(kept)) }
  }
  private async download(owner: Photo, path: string): Promise<void> {
    const signal = AbortSignal.any([owner.abort.signal, this.auth.signal, AbortSignal.timeout(45000)])
    this.display?.validate()
    // #170 C: a signed URL carries its own right to read — fetched as it is, with no token of this account on it.
    const authorization = owner.signed ? { idToken: '', appCheckToken: '' } : await this.auth.authorize(signal, false)
    signal.throwIfAborted(); this.display?.validate()
    const response = await morseFetch(owner.signed ?? `https://firebasestorage.googleapis.com/v0/b/${storageBucket}/o/${encodeURIComponent(path)}?alt=media`, {
      signal, redirect: 'error', credentials: 'omit', cache: 'no-store',
      headers: owner.signed ? {} : { Authorization: `Firebase ${authorization.idToken}`, 'X-Firebase-AppCheck': authorization.appCheckToken }
    })
    if (owner.signed && (response.status === 403 || response.status === 400)) { await response.body?.cancel(); throw new SignedRefused(`Signed profile image refused status=${response.status}`) }
    const length = response.headers.get('content-length'), size = length === null ? null : Number(length)
    const bound = this.display ? this.display.maxBytes + 1 : limit
    if (!response.ok || !response.body || (size !== null && (!Number.isSafeInteger(size) || size <= 0 || size >= bound))) {
      await response.body?.cancel(); if (interruptedStatus(response.status)) throw new RangeInterrupted('Profile image later'); throw new Error(`Invalid profile image response status=${response.status} length=${length ?? 'none'}`)
    }
    const reader = response.body.getReader(), chunks: Buffer[] = []
    let total = 0
    try {
      while (true) {
        const chunk = await reader.read(); signal.throwIfAborted(); this.display?.validate()
        if (this.selected !== owner) throw new Error('Profile changed')
        if (chunk.done) break
        total += chunk.value.byteLength
        if (total >= bound) throw new Error('Profile image too large')
        chunks.push(Buffer.from(chunk.value))
      }
      if (!total || (size !== null && total !== size)) throw new Error('Incomplete profile image')
      const joined = Buffer.concat(chunks, total)
      try { this.accept(owner, joined) } catch (error) { joined.fill(0); throw error }
      signal.throwIfAborted(); this.display?.validate()
      this.note('photo-ready')
      userpicCacheFor(this.auth)?.write(owner.key, owner.bytes!, owner.mime)
      this.value = { url: userpicURL(owner.token), status: 'ready', message: '' }; this.changed()
    } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); for (const chunk of chunks) chunk.fill(0) }
  }
  // The picture passes the same format and size checks whether it was downloaded or read from the cache file.
  private accept(owner: Photo, bytes: Buffer): void {
    let mime: string
    if (this.display) {
      const info = backgroundImageInfo(bytes)
      if (bytes.length > this.display.maxBytes || info.width * info.height > this.display.maxPixels) throw new Error(`Profile avatar dimensions too large ${info.width}x${info.height}`)
      mime = info.type
    } else mime = imageType(bytes)
    owner.bytes = bytes; owner.mime = mime
    rememberImage(owner.key, bytes, mime)
  }
  response(token: string, request: Request): Response {
    try { this.display?.validate() } catch { return new Response(null, { status: 403 }) }
    const owner = this.selected
    if (!owner?.bytes || owner.token !== token || this.value.status !== 'ready' || !['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 403 })
    return new Response(request.method === 'HEAD' ? null : new Uint8Array(owner.bytes), { headers: {
      'Content-Type': owner.mime, 'Content-Length': String(owner.bytes.length), 'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox"
    } })
  }
}
