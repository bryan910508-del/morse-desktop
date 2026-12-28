import type { ChatMessage } from '../../shared/model'
import { reactionMap, reactionsFromMap, reactionVersion, type FirestoreDocument } from '../network/firestore-values'

// #906 (held-messages.ts): a message's reactions as this account is to see them: its own taken out of what both read, and those kept for it put in.
export function withOwnReactions(map: Record<string, unknown>, uid: string, mine: readonly string[]): Record<string, unknown> {
  const next: Record<string, unknown> = {}
  for (const [emoji, users] of Object.entries(map)) if (Array.isArray(users)) { const rest = users.filter(user => user !== uid); if (rest.length) next[emoji] = rest }
  for (const emoji of mine) next[emoji] = [...(next[emoji] as unknown[] | undefined ?? []), uid]
  return next
}

// reactionUpdated (docs/reaction-socket-contract-2026-09-22.md §3) carries a message's whole reaction state, as
// Telegram's updateMessageReactions replaces a message's ReactionsMessageAttribute. It arrives before the message
// document does; until the document has caught up with that reactionVersion, the event's state is the one shown,
// and after that the document is authoritative again (the Firestore path stays, and agrees).
export class ReactionUpdates {
  private readonly updates = new Map<string, { map: Record<string, unknown>; version: number }>()

  // False when the event is no newer than what is known already.
  remember(messageId: string, map: Record<string, unknown>, version: number, doc: FirestoreDocument | undefined): boolean {
    if (!Number.isSafeInteger(version) || version < 0) return false
    if (doc && reactionVersion(doc) >= version) return false
    const known = this.updates.get(messageId)
    if (known && known.version >= version) return false
    this.updates.set(messageId, { map, version })
    if (this.updates.size > 500) this.updates.delete(this.updates.keys().next().value!)
    return true
  }
  // The reactions to show for this document: the event's while it is ahead of the document, otherwise none.
  // `mine` (#906): what the server keeps of this account's own reactions to it apart from the document; while it is there, it is those that are shown.
  reactions(messageId: string, doc: FirestoreDocument | undefined, uid: string, nameOf?: (uid: string) => string, mine: readonly string[] | null = null): ChatMessage['reactions'] | null {
    let update = this.updates.get(messageId)
    if (update && doc && reactionVersion(doc) >= update.version) { this.updates.delete(messageId); update = undefined }
    if (mine) return reactionsFromMap(withOwnReactions(update?.map ?? (doc ? reactionMap(doc) : {}), uid, mine), uid, nameOf)
    return update ? reactionsFromMap(update.map, uid, nameOf) : null
  }
  clear(): void { this.updates.clear() }
}
