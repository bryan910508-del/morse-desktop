import type { FirestoreReader } from '../network/firestore-rpc'
import { boolField, documentVersion, documents, mapField, stringField, type FirestoreDocument, type WireObject } from '../network/firestore-values'
import type { ContactSummary } from '../../shared/contacts'
import { recordAvatarStep } from '../platform/avatar-diagnostics'
import { userpicCacheFor, type UserpicCache } from './userpic-cache'
import type { OfficialKind } from '../../shared/model'
import { photoVisible } from '../../shared/profile-photo'

// Data::Session holds one PeerData for every person, fed by one stream of peer data, and every row, box and profile
// paints from it: no screen opens a read of its own, and scrolling opens nothing. Morse reads the same three things —
// the person's current name, their picture and whether they still have this account as a contact — for every contact
// of this account, ten documents a target as the channel list reads its channels. users/{me}/contacts/{uid}.displayName
// is only the name copied when the contact was added (iOS MorseUser.fromContactCache), which nothing rewrites when the
// person renames.
export const peerProfileGroup = 5
// A7 §3-1: what others may see of a person is the public profile the server makes from their account document
// (syncMorsePublicProfile) — userId, displayName, photoURL, bio, publicKey, personalChannelId, accountDeleted. The
// account document itself is the person's own, and A7 §3-2 closes it to everyone else (Telegram: users.getFullUser
// hands out what the person's privacy settings allow, never the settings or the account). No document yet means the
// server has not made it: the person is unknown, not gone.
export function publicProfilePath(uid: string): string { return `${documents}/publicProfiles/${uid}` }

// #596 (contracts/564-596-channel-identity.md): from the servers of 2-02 a person's Morse ID and introduction also stand in a place only they and
// those who keep each other as contacts may read; a while later the public profile holds neither. That place is read only for a contact whose public
// profile has no ID any more (nothing more is read until then), both words from it; refused, missing or cut off leaves what was known.
export function mutualProfilePath(uid: string): string { return `${publicProfilePath(uid)}/mutual/profile` }
export interface MutualIdentity { userId: string; bio: string }
export const identityOf = (doc: FirestoreDocument): MutualIdentity => ({ userId: stringField(doc.fields, 'userId', 160).trim(), bio: stringField(doc.fields, 'bio', 500) })
const identityReads = 4

// A13 §9-2 (Telegram's `support` flag on the support account): `official: 'support'` is written by the server only;
// the badge is drawn from it alone, never from a name that says «Morse».
export type { OfficialKind }
// B111: the field's two values, nothing else (contracts/B111 §5-6).
export const officialKind = (value: string): OfficialKind | null => value === 'support' || value === 'system' ? value : null
// photo: the picture for a person on this account's contact list (`mutual` says whether they put this account on
// theirs). photoEveryone (B180): the picture for a person who is not on it — only what they show to everyone, since
// «they put me on their list» alone is not mutual.
// userId (⑥): the person's Morse ID, for the chat list's search.
export interface PeerProfile { name: string; photo: string; mutual: boolean; official: OfficialKind | null; photoEveryone: string; userId: string }
// B153: the person's rule for their picture, written by the server into the public profile (privacy.photo).
export function photoPrivacyOf(fields: Record<string, WireObject>): string { return stringField(mapField(fields, 'privacy'), 'photo', 32) }
export function decodePeerProfile(doc: FirestoreDocument | undefined, mutual: boolean): PeerProfile | null {
  if (!doc || boolField(doc.fields, 'accountDeleted')) return null
  const name = stringField(doc.fields, 'displayName', 512).trim()
  if (!name) return null
  const privacy = photoPrivacyOf(doc.fields), photoURL = stringField(doc.fields, 'photoURL', 10000)
  const shown = photoVisible({ deleted: false, privacy, mutual })
  return { name, photo: shown ? photoURL : '', mutual, official: officialKind(stringField(doc.fields, 'official', 32)),
    photoEveryone: photoVisible({ deleted: false, privacy, mutual: false }) ? photoURL : '', userId: stringField(doc.fields, 'userId', 160).trim() }
}
// #595: a contact's Morse ID is shown when they keep this account too; an official account's never.
export function idShown(profile: PeerProfile | null): boolean { return Boolean(profile?.mutual) && !profile!.official }
// The name on this device's alias first, then the person's current name, then the copy in the contact document.
export function contactNames(item: ContactSummary, label: string | undefined, current: string): { displayName: string; originalName: string } {
  const originalName = current || item.displayName
  return { displayName: label || originalName, originalName }
}

interface Group { uids: string[]; failed: boolean; answered: boolean; stop(): void }
// Whose profiles are read: this account's contacts (with whether each still has this account as a contact, which the
// picture waits on), or the authors of the comments on screen (A8 §4, Telegram R-41: a comment shows its author as
// they are now, their public name and picture). B266/B153 §4: an author's picture follows the same rule as anywhere —
// read here without the reciprocal entry, so as someone not mutual (only a picture shown to everyone); an author who
// is this account's contact is drawn with the contacts' own read (ChannelComments.contactPhoto).
export type PeerProfileKind = 'contacts' | 'authors'
export class PeerProfiles {
  private reader: FirestoreReader | null = null
  private groups: Group[] = []
  // B266 ⑥ (B153 §4 «서로 연락처를 아직 모를 때»): the last answer for each person — their public profile and whether they
  // keep this account — and the picture decided from it when it is read, with whether they are this account's contact
  // then: mutual = this account's contact ∧ kept by them. A person joining or leaving the contacts needs no new read.
  private answers = new Map<string, { doc: FirestoreDocument | undefined; reciprocal: boolean }>()
  private answered = new Set<string>()
  private gone = new Set<string>()
  private closed = false
  // #596: what the place of their own said of each, the public profile it was last read for, and who waits to be read.
  private readonly identities = new Map<string, MutualIdentity>()
  private readonly identified = new Map<string, string>()
  private readonly waiting = new Set<string>()
  private reading = 0
  private readonly cache: UserpicCache | null
  constructor(private readonly uid: string, auth: object, private readonly signal: AbortSignal, private readonly changed: () => void,
    // ProfilePhotoHistory.save: the address of a picture this device has just seen of this person.
    private readonly seen?: (uid: string, raw: string) => void, private readonly kind: PeerProfileKind = 'contacts',
    // Whether a person is this account's contact now (ContactsSession.has; an author's reader asks the contacts' own). A
    // contacts' reader given none reads only contacts.
    private readonly isContact: (uid: string) => boolean = () => kind === 'contacts',
    // #596: a person's ID or introduction came from their own place (the profile open now is drawn again).
    private readonly named: (uid: string) => void = () => {},
    // #908: whose public name is kept on this device for the next start: this account's contacts and its 1:1 peers, who are
    // read again at every start. Of anyone else a name kept could grow old with nobody to correct it.
    private readonly keepsName: (uid: string) => boolean = () => false) {
    // The picture this account may see of a person is what is drawn first next time — remembered per account
    // (UserpicCache 'user:<uid>'), the «last answer» of B153 §4.
    this.cache = userpicCacheFor(auth)
  }
  private decide(uid: string): PeerProfile | null {
    const answer = this.answers.get(uid)
    const profile = answer ? decodePeerProfile(answer.doc, this.kind === 'contacts' && answer.reciprocal && this.isContact(uid)) : null
    return profile?.mutual && !profile.userId ? { ...profile, userId: this.identities.get(uid)?.userId ?? '' } : profile
  }
  // #596: the ID and introduction of a contact whose public profile has none.
  identity(uid: string): MutualIdentity | null { return this.closed ? null : this.identities.get(uid) ?? null }
  identify(uid: string): void { if (!this.closed) { this.waiting.add(uid); this.identifyNext() } }
  private identifyOnce(uid: string): void {
    const answer = this.answers.get(uid), doc = answer?.doc
    if (this.kind !== 'contacts' || !doc || !answer.reciprocal || !this.isContact(uid) || boolField(doc.fields, 'accountDeleted') || stringField(doc.fields, 'userId', 160).trim() ||
      officialKind(stringField(doc.fields, 'official', 32)) || this.identified.get(uid) === documentVersion(doc)) return
    this.identified.set(uid, documentVersion(doc)); this.identify(uid)
  }
  private identifyNext(): void {
    while (this.reading < identityReads && this.waiting.size && this.reader && !this.closed) {
      const uid = this.waiting.values().next().value!, reader = this.reader
      this.waiting.delete(uid); this.reading++
      void Promise.resolve().then(() => reader.getDocument(mutualProfilePath(uid), this.signal)).then(doc => {
        const next = doc && identityOf(doc), before = this.identities.get(uid)
        if (this.closed || !next || (before?.userId === next.userId && before.bio === next.bio)) return
        this.identities.set(uid, next); this.changed(); this.named(uid)
      }).catch(() => { this.identified.delete(uid) }).finally(() => { this.reading--; this.identifyNext() })
    }
  }
  // The picture remembered as the last answer: an author's reader leaves a contact's to the contacts' own read.
  private remember(uid: string): void {
    if (this.kind === 'authors' && this.isContact(uid)) return
    if (this.keepsName(uid)) this.cache?.keepName(uid, this.decide(uid)?.name || null)
    this.cache?.confirm(`user:${uid}`, this.decide(uid)?.photo || null)
  }
  // The contacts changed: the same answers, decided again — and remembered as such.
  recheck(): void {
    if (this.closed) return
    for (const uid of this.answered) { this.remember(uid); this.identifyOnce(uid) }
    this.changed()
  }

  // What this account knows about the person now, or null while nothing has been read.
  profile(uid: string): PeerProfile | null { return this.closed ? null : this.decide(uid) }
  // Whether the read for this person has answered at all: until it has, a row draws the picture last confirmed.
  hasAnswer(uid: string): boolean { return !this.closed && this.answered.has(uid) }
  // #173 preview lock (review 12-03 14:5x): whether this person surely keeps this account as a contact and is one of its
  // contacts — the read answered and nothing refused it since. Not answered yet or refused = not sure (false).
  mutual(uid: string): boolean { return this.hasAnswer(uid) && this.profile(uid)?.mutual === true }
  name(uid: string): string { return this.profile(uid)?.name ?? '' }
  // #908: the name last read here of a person whose profile has not answered in this run; '' once it has, or when none is kept.
  keptName(uid: string): string { return this.closed || this.answered.has(uid) ? '' : this.cache?.keptName(uid) ?? '' }
  userId(uid: string): string { return this.profile(uid)?.userId ?? '' }
  // The person's public profile says the account was deleted.
  withdrawn(uid: string): boolean { return !this.closed && this.gone.has(uid) }
  photo(uid: string): string { return this.profile(uid)?.photo ?? '' }
  // B180: the picture by B153's rule for this person — one on the contact list by their rule, anyone else only by «everyone».
  photoFor(uid: string, contact: boolean): string { const profile = this.profile(uid); return (contact ? profile?.photo : profile?.photoEveryone) ?? '' }
  official(uid: string): OfficialKind | null { return this.profile(uid)?.official ?? null }

  // A contact added or removed restarts only its own target; the others keep what they know.
  bind(reader: FirestoreReader | null, uids: Iterable<string>): void {
    if (this.closed) return
    const wanted = new Set(uids)
    if (reader !== this.reader) { this.stopAll(); this.reader = reader }
    if (!reader) return
    this.identifyNext()
    this.groups = this.groups.filter(group => {
      // A person whose read was refused stays unknown until the reader changes: asking again with every change of the
      // contact list would only be refused again.
      if (group.uids.every(uid => wanted.has(uid))) return true
      group.stop()
      for (const uid of group.uids) if (!wanted.has(uid)) { this.answers.delete(uid); this.answered.delete(uid); this.gone.delete(uid); this.identities.delete(uid); this.identified.delete(uid); this.waiting.delete(uid) }
      return false
    })
    const assigned = new Set(this.groups.flatMap(group => group.uids))
    const free = [...wanted].filter(uid => !assigned.has(uid)).sort()
    for (let offset = 0; offset < free.length; offset += peerProfileGroup) this.watch(reader, free.slice(offset, offset + peerProfileGroup))
  }
  private watch(reader: FirestoreReader, uids: string[]): void {
    const names = new Map<string, { uid: string; reciprocal: string }>()
    for (const uid of uids) names.set(publicProfilePath(uid), { uid, reciprocal: `${documents}/users/${uid}/contacts/${this.uid}` })
    const paths = [...names.keys(), ...(this.kind === 'contacts' ? [...names.values()].map(entry => entry.reciprocal) : [])]
    const group: Group = { uids, failed: false, answered: false, stop: () => {} }
    this.groups.push(group)
    const current = (): boolean => !this.closed && this.groups.includes(group)
    group.stop = reader.watch({ documents: { documents: paths } }, this.signal, {
      snapshot: rows => {
        if (!current()) return
        if ([...rows.keys()].some(name => !paths.includes(name))) { this.fail(group, 'profile-scope-mismatch'); return }
        group.answered = true
        let changed = false
        for (const [root, entry] of names) {
          const doc = rows.get(root), previous = this.decide(entry.uid), wasGone = this.gone.has(entry.uid)
          // #596: the ID left the public profile while this ran: what it said stands until the other place has answered.
          const had = this.answers.get(entry.uid)?.doc
          if (this.kind === 'contacts' && doc && had && identityOf(had).userId && !identityOf(doc).userId && !this.identities.has(entry.uid)) this.identities.set(entry.uid, identityOf(had))
          this.answers.set(entry.uid, { doc, reciprocal: this.kind === 'contacts' && rows.has(entry.reciprocal) })
          const next = this.decide(entry.uid)
          if (doc && boolField(doc.fields, 'accountDeleted')) this.gone.add(entry.uid); else this.gone.delete(entry.uid)
          this.remember(entry.uid); this.identifyOnce(entry.uid)
          if (next?.photo && this.kind === 'contacts') this.seen?.(entry.uid, next.photo)
          if (!this.answered.has(entry.uid)) { this.answered.add(entry.uid); changed = true }
          if (wasGone !== this.gone.has(entry.uid)) changed = true
          // B178 §2-5: a mark that comes or goes alone is drawn again too.
          if (previous?.name === next?.name && previous?.photo === next?.photo && previous?.mutual === next?.mutual && previous?.official === next?.official && previous?.photoEveryone === next?.photoEveryone && previous?.userId === next?.userId) continue
          changed = true
          recordAvatarStep(this.kind, entry.uid, !next ? 'profile-not-usable' : next.photo ? 'photo-address-found' : !next.mutual ? 'not-mutual-contact' : 'no-photo-address')
        }
        if (changed) this.changed()
      },
      // A stream renewal or network retry reads the same documents again; what is known stays until then.
      reconnecting: () => {},
      state: (state, error) => { if (current() && state === 'error') this.fail(group, `profile-watch-error:${error?.code ?? ''}`) }
    }, paths.length, 4 * 1024 * 1024, undefined, { shared: true })
  }
  // A refused read leaves the people of that target unknown: their rows fall back to the saved name and picture. A
  // target fails as a whole when one of its documents is refused, so a shared one is split first and each person read
  // on their own: one person's refusal does not leave the others beside them unknown.
  private fail(group: Group, step: string): void {
    group.failed = true; group.stop()
    if (group.uids.length > 1 && this.reader && !this.closed) {
      this.groups = this.groups.filter(item => item !== group)
      for (const uid of group.uids) { recordAvatarStep(this.kind, uid, `${step}:split`); this.watch(this.reader, [uid]) }
      return
    }
    let changed = false
    for (const uid of group.uids) {
      recordAvatarStep(this.kind, uid, step)
      const hadProfile = this.answers.delete(uid), hadAnswer = this.answered.delete(uid), wasGone = this.gone.delete(uid)
      changed = hadProfile || hadAnswer || wasGone || changed
    }
    if (changed) this.changed()
  }
  private stopAll(): void {
    for (const group of this.groups) group.stop()
    this.groups = []
  }
  clear(): void { this.stopAll(); this.reader = null; this.answers.clear(); this.answered.clear(); this.gone.clear() }
  // The picture remembered for a person from the last answer this account had (B153 §4), '' when there was none.
  remembered(uid: string): string { return this.closed ? '' : this.cache?.known(`user:${uid}`) ?? '' }
  close(): void { this.closed = true; this.clear(); this.identities.clear(); this.identified.clear(); this.waiting.clear() }
}

// A row reaches its account's peer data through the credentials every loader is given.
const registry = new WeakMap<object, PeerProfiles>()
export function registerPeerProfiles(credentials: object, profiles: PeerProfiles): void { registry.set(credentials, profiles) }
export function peerProfilesFor(credentials: object): PeerProfiles | null { return registry.get(credentials) ?? null }
