import { useSyncExternalStore } from 'react'
import { bumpRecent, recentIds, removeRecent } from '../../../shared/recent-search'

// Backlog #81 ⓐ: the chats chosen from earlier searches (shared/recent-search.ts), kept on this device per account, as
// tdesktop keeps RecentPeers in the session's local storage (writeSearchSuggestionsDelayed). It goes with the account when
// the account leaves this Desktop (account-window-values.ts).
const key = (accountUid: string): string => `morse.recentSearch.${accountUid}`
const held = new Map<string, string[]>()
const listeners = new Set<() => void>()
const emit = (): void => { for (const listener of [...listeners]) listener() }
const subscribe = (listener: () => void): (() => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
const none: string[] = []

export function recentSearch(accountUid: string): string[] {
  const cached = held.get(accountUid)
  if (cached) return cached
  let value: string[] = none
  try { value = recentIds(JSON.parse(localStorage.getItem(key(accountUid)) ?? '[]')) } catch { /* nothing kept */ }
  held.set(accountUid, value)
  return value
}
function keep(accountUid: string, next: string[]): void {
  held.set(accountUid, next)
  try {
    if (next.length) localStorage.setItem(key(accountUid), JSON.stringify(next))
    else localStorage.removeItem(key(accountUid))
  } catch { /* this window still shows it; per-device convenience only */ }
  emit()
}
export function bumpRecentSearch(accountUid: string, chatId: string): void {
  const list = recentSearch(accountUid)
  if (list[0] !== chatId) keep(accountUid, bumpRecent(list, chatId))
}
export function removeRecentSearch(accountUid: string, chatId: string): void { keep(accountUid, removeRecent(recentSearch(accountUid), chatId)) }
export function clearRecentSearch(accountUid: string): void { keep(accountUid, []) }
export function forgetRecentSearch(accountUid: string): void {
  try { localStorage.removeItem(key(accountUid)) } catch { /* nothing kept, nothing to forget */ }
  held.delete(accountUid)
  emit()
}
export function useRecentSearch(accountUid: string): string[] {
  return useSyncExternalStore(subscribe, () => recentSearch(accountUid))
}
