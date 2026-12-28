import { boolField, displayField, type FirestoreDocument } from '../network/firestore-values'
import type { LeftName, LeftNameCommand } from '../storage/left-name-table'
import { tr } from '../../shared/i18n'

// #704 (contracts/704-left-member-names.md): the name on the old messages of a person no longer in the group. The server keeps
// a room's copies for its members alone, so a message lost its writer's name when they left; Telegram's points at the person,
// whose name is their own. A writer the room does not hold is read from their public profile — once in a run, two at a time, the
// newest message's first — and stays on this device. Whom not to ask (a discussion's channel) is the session's to say.
const atOnce = 2, retryMs = 60_000, longestRetryMs = 30 * 60_000
export interface LeftNamesPort {
  // Throws while there is no line, or when the read is refused; null when the person has no public profile.
  read(uid: string): Promise<FirestoreDocument | null>
  store<T>(command: LeftNameCommand): Promise<T>
  changed(): void
}
// '' for an account that was deleted; null when the profile says no name.
export function leftNameOf(doc: FirestoreDocument | null): string | null {
  if (!doc) return null
  return boolField(doc.fields, 'accountDeleted') ? '' : displayField(doc.fields, 'displayName', 512).trim() || null
}
export class LeftNames {
  private readonly names = new Map<string, string>()
  private readonly answered = new Set<string>()
  private readonly waiting = new Set<string>()
  private readonly reading = new Set<string>()
  private readonly failed = new Set<string>()
  private loaded: Promise<void> | null = null
  private tries = 0
  private telling?: ReturnType<typeof setTimeout>
  private again?: ReturnType<typeof setTimeout>
  private closed = false
  private resting = false
  constructor(private readonly port: LeftNamesPort, private readonly together = atOnce) {}
  // The names this device read before, for a room drawn before (or without) an answer.
  load(): void {
    this.loaded ??= this.port.store<LeftName[]>({ kind: 'left-names-read' }).then(rows => {
      let changed = false
      for (const row of rows) if (!this.names.has(row.uid)) { this.names.set(row.uid, row.name); changed = true }
      if (changed) this.tell()
    }).catch(() => { this.loaded = null })
  }
  known(uid: string): string { const name = this.names.get(uid); return name === '' ? tr('탈퇴한 계정') : name ?? '' }
  // The name as known now; one not read in this run is asked for.
  name(uid: string): string {
    this.resting = false
    if (!this.closed && !this.answered.has(uid) && !this.reading.has(uid) && !this.failed.has(uid)) { this.waiting.add(uid); this.next() }
    return this.known(uid)
  }
  // The line is back, or a while went by: what could not be read is asked for again.
  retryNow(): void {
    clearTimeout(this.again); this.again = undefined
    for (const uid of this.failed) this.waiting.add(uid)
    this.failed.clear(); this.next()
  }
  // The list that asked was closed: nobody more is asked for, and the next time it opens each is read again (a person may have a new name).
  rest(): void { this.resting = true; this.tries = 0; clearTimeout(this.again); this.again = undefined; this.waiting.clear(); this.failed.clear(); this.answered.clear() }
  private next(): void {
    for (const uid of this.waiting) {
      if (this.closed || this.reading.size >= this.together) return
      this.waiting.delete(uid); this.reading.add(uid)
      void this.read(uid)
    }
  }
  private async read(uid: string): Promise<void> {
    try {
      const name = leftNameOf(await this.port.read(uid))
      if (this.closed) return
      this.answered.add(uid); this.tries = 0
      // No profile, or one with no name: what was known stays, and nothing empty is written down.
      if (name !== null && this.names.get(uid) !== name) {
        this.names.set(uid, name); this.tell()
        void this.port.store({ kind: 'left-name-save', row: { uid, name } }).catch(() => {})
      }
    } catch {
      if (this.closed || this.resting) return
      this.failed.add(uid)
      this.again ??= setTimeout(() => this.retryNow(), Math.min(longestRetryMs, retryMs * 2 ** this.tries++))
    } finally { this.reading.delete(uid); this.next() }
  }
  // Several answers together draw the room once.
  private tell(): void { this.telling ??= setTimeout(() => { this.telling = undefined; if (!this.closed) this.port.changed() }, 50) }
  close(): void { this.closed = true; clearTimeout(this.telling); clearTimeout(this.again); this.waiting.clear() }
}
