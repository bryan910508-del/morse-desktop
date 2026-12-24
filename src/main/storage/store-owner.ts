import type Database from 'better-sqlite3-multiple-ciphers'

// Whose sign-in the account's store was written under. #715: the one before of the same account, signed in again on this
// device without having been signed out (contracts.ts earlierScopes), is still its owner — what waits there, unsent messages
// and drafts, stays, as an account of tdesktop that is only disconnected keeps its local storage. Anything else, a sign-out
// among it (the record goes with it, so nothing leads back), answers false: the store is emptied for the new owner.
export function keepsStore(db: Database.Database, scope: string, earlier: readonly string[]): boolean {
  const owner = db.prepare('SELECT scope FROM owner LIMIT 1').get() as { scope: string } | undefined
  if (!owner || (owner.scope !== scope && !earlier.includes(owner.scope))) return false
  if (owner.scope !== scope) db.prepare('UPDATE owner SET scope=?').run(scope)
  return true
}
