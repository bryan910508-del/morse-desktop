import { useSyncExternalStore } from 'react'

// #342: what the open room's search looks for and which messages it found, for their bubbles to mark (shared/search-highlight.ts foundRun). One search is
// open at a time; its room is named as its translations are (a chat's id, an inquiry room's inquiryQueueChatId), so the preview of a forward is not one.
interface Found { accountUid: string; roomId: string; query: string; ids: ReadonlySet<string> }
let now: Found | null = null
const listeners = new Set<() => void>()
const subscribe = (listener: () => void): (() => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
const set = (next: Found | null): void => { now = next; for (const listener of [...listeners]) listener() }

// Until the returned call, or the search after it.
export function showFound(accountUid: string, roomId: string, query: string, ids: readonly string[]): () => void {
  const mine: Found = { accountUid, roomId, query, ids: new Set(ids) }
  set(mine)
  return () => { if (now === mine) set(null) }
}
export function useFoundQuery(accountUid: string, roomId: string, messageId: string): string | null {
  const get = (): string | null => now && now.accountUid === accountUid && now.roomId === roomId && now.ids.has(messageId) ? now.query : null
  return useSyncExternalStore(subscribe, get, get)
}
