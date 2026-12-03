import { readFileSync, renameSync, writeFileSync } from 'node:fs'

// B594 덧 · self-review #6 (reports/desktop/2026-11-12-1217-self-review.md, review 21:3x): the accounts that left this
// Desktop for good (purged) and whose window values (the archive's place, archive-placement.ts) the window has not
// forgotten yet. Kept in memory only, they were lost when the app ended before the window took them, and the account's
// old choice came back when it signed in again. They are kept in a small file next to the app's other settings until
// the window takes them; an account that signs in again leaves the list, so its new choices are not wiped.
export interface ForgottenStore {
  read(): string | null
  write(text: string): void
}
export function fileStore(path: string): ForgottenStore {
  return {
    read: () => { try { return readFileSync(path, 'utf8') } catch { return null } },
    write: text => { const temporary = `${path}.tmp`; writeFileSync(temporary, text, { mode: 0o600 }); renameSync(temporary, path) }
  }
}

const uidPattern = /^[A-Za-z0-9_-]{1,128}$/

export class ForgottenAccounts {
  private readonly uids = new Set<string>()
  constructor(private readonly store: ForgottenStore) {
    const text = store.read()
    if (!text) return
    try {
      const parsed: unknown = JSON.parse(text)
      if (Array.isArray(parsed)) for (const uid of parsed) if (typeof uid === 'string' && uidPattern.test(uid)) this.uids.add(uid)
    } catch { /* a damaged file forgets nothing more */ }
  }
  get size(): number { return this.uids.size }
  // An account purged from this Desktop: its window values go when the window next takes the list.
  add(uid: string): void {
    if (!uidPattern.test(uid) || this.uids.has(uid)) return
    this.uids.add(uid); this.save()
  }
  // An account signed in again before the window took it: what it chooses now stays.
  signedIn(uid: string): void {
    if (this.uids.delete(uid)) this.save()
  }
  // The window forgets these now (account-window-values.ts takeForgottenAccounts).
  take(): string[] {
    const uids = [...this.uids]
    if (uids.length) { this.uids.clear(); this.save() }
    return uids
  }
  private save(): void {
    try { this.store.write(JSON.stringify([...this.uids])) } catch { /* kept in memory for this run at least */ }
  }
}
