import type { PeerPhotoCommand } from '../storage/peer-photo-table'
import { maxPeerPhotos } from '../storage/peer-photo-table'
import type { ReadCredentials } from '../network/firestore-rpc'
import { avatarDisplayLimits, pathFor, ProfilePhoto } from './profile-photo'
import { photoFileThere } from '../network/photo-file'
import type { AlbumPhoto } from '../../shared/profile'

type Store = <T>(command: PeerPhotoCommand) => Promise<T>

const placeOf = (raw: string, uid: string): string => pathFor(raw, uid) ?? raw

// Telegram opens a peer's picture from its profile and walks the peer's photo album with the arrows
// (UserPhotos / SharedMediaWithLastSlice). Morse's server keeps no album: what a person's pictures were is only
// what this device watched go by, so — as iOS does with ProfilePhotoHistory — every address seen for a person is
// remembered here, newest first, twenty of them, and those are the pictures the arrows walk.
export class PeerPhotoAlbum {
  private readonly seen = new Map<string, string>()
  private opened: { uid: string; addresses: string[]; stored: string[]; index: number; photo: ProfilePhoto | null } | null = null
  private closed = false
  constructor(private readonly auth: ReadCredentials, private readonly store: Store, private readonly changed: () => void,
    private readonly there: (path: string) => Promise<boolean | null> = path => photoFileThere(auth, path)) {}

  // Every surface that learns a person's current picture says so; the same address twice is not written twice.
  remember(uid: string, raw: string): void {
    if (this.closed || !uid || !raw || raw.length > 10000) return
    if (this.seen.get(uid) === raw) return
    this.seen.set(uid, raw)
    void this.store({ kind: 'peer-photo-seen', uid, raw, at: Date.now() }).catch(() => {})
  }

  // The pictures of this person, newest first, with the one being shown now always at the front.
  async open(uid: string, current: string): Promise<{ count: number }> {
    if (this.closed) return { count: 0 }
    this.close()
    const stored = await this.store<string[]>({ kind: 'peer-photos-read', uid }).catch(() => [] as string[])
    if (this.closed) return { count: 0 }
    // #856: the same file is the same picture, whatever token its address carries.
    const places = new Set<string>()
    const addresses = [current, ...stored].filter(raw => { const place = raw && placeOf(raw, uid); return Boolean(place) && !places.has(place) && Boolean(places.add(place)) }).slice(0, maxPeerPhotos)
    this.opened = { uid, addresses, stored, index: 0, photo: null }
    return { count: addresses.length }
  }
  // One picture at a time is held, as one selection is: once the next is there, the one before it is freed.
  // #856: the server is asked whether the file is there, also for a picture this device still holds. One that is gone leaves the album, and the next that way
  // is shown in its place. One that cannot be drawn is passed over in this opening only: its row stays for another time.
  async show(uid: string, index: number): Promise<AlbumPhoto | null> {
    const opened = this.opened
    if (this.closed || !opened || opened.uid !== uid || index < 0 || index >= opened.addresses.length) return null
    const back = index < opened.index, before = opened.photo
    const current = (): boolean => !this.closed && this.opened === opened
    const told = (url: string | null, why?: AlbumPhoto['why']): AlbumPhoto => ({ url, index: opened.index, count: opened.addresses.length, ...(why ? { why } : {}) })
    for (let at = index; at >= 0 && at < opened.addresses.length;) {
      const raw = opened.addresses[at]!, place = pathFor(raw, uid), asked = at > 0 && place ? this.there(place) : Promise.resolve(null)
      // Every picture keeps the one address of its own (userpicURL), so one already drawn is shown at once.
      const photo = new ProfilePhoto(uid, this.auth, () => this.changed(), '__profile-photo', {
        ...avatarDisplayLimits,
        validate: () => { if (!current() || opened.photo !== photo) throw new Error('Album closed') }
      }, 'gate')
      opened.photo = photo
      await photo.select(raw)
      const value = photo.snapshot, ready = value.status === 'ready' && Boolean(value.url)
      // A held picture does not wait long for the answer; a late «gone» takes the row for the next time (below).
      void asked.then(there => { if (there === false && !photo.hiddenByRule) this.forget(opened.stored, uid, raw) })
      const there = ready ? await Promise.race([asked, new Promise<null>(done => { setTimeout(() => done(null), 1500).unref?.() })]) : await asked
      if (!current() || opened.photo !== photo) { before?.clear(); return null }
      if (ready && there !== false) { before?.clear(); opened.index = at; return told(value.url) }
      const hidden = photo.hiddenByRule
      photo.clear(); opened.photo = before
      // The server's rule hides the person now: kept for when it shows them again (bundle 0315 security pass).
      if (hidden) return told(null, 'hidden')
      if (at > 0) { opened.addresses.splice(at, 1); if (at < opened.index) opened.index-- }
      if (there !== false) return told(null, 'failed')
      if (back) at--
    }
    return told(null)
  }
  private forget(stored: string[], uid: string, gone: string): void {
    const place = placeOf(gone, uid)
    for (const raw of stored) if (placeOf(raw, uid) === place) void this.store({ kind: 'peer-photo-forget', uid, raw }).catch(() => {})
  }
  response(token: string, request: Request): Response {
    return this.opened?.photo?.response(token, request) ?? new Response(null, { status: 403 })
  }
  get count(): number { return this.opened?.addresses.length ?? 0 }
  close(): void {
    this.opened?.photo?.clear()
    this.opened = null
  }
  dispose(): void { this.closed = true; this.close(); this.seen.clear() }
}
