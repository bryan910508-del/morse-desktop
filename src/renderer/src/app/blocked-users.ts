import { useSyncExternalStore } from 'react'
import type { BlockTarget, BlockedUser } from '../../../shared/account-tools'
import { trackWrite } from './drafts'
import { desktop, useDesktop } from './store'

// Self-review 11-20 18:4x: the people this account blocked as main listens to them (contacts snapshot) — what the field,
// the drop and the share box decide by. null: not read yet. The list above is the settings screen's, with names.
const blockedOf = (snapshot: typeof desktop.value, accountUid: string): string[] | null =>
  snapshot?.activeAccountUid === accountUid ? snapshot.contacts?.blocked ?? null : null
export function useBlockedUids(accountUid: string): string[] | null {
  return useDesktop(snapshot => blockedOf(snapshot, accountUid))
}
// At the moment a press is handled, not the render the menu was opened in.
export function blockedUidsNow(accountUid: string): string[] | null { return blockedOf(desktop.value, accountUid) }

// users/{uid}/blocked as last read for the signed-in account.
let state: { accountUid: string; users: BlockedUser[] } | null = null
const listeners = new Set<() => void>()
const subscribe = (listener: () => void): (() => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }

export async function loadBlockedUsers(accountUid: string): Promise<BlockedUser[]> {
  const users = await window.morse.blockedUsers(accountUid)
  state = { accountUid, users }
  for (const listener of [...listeners]) listener()
  return users
}
export function useBlockedUsers(accountUid: string): BlockedUser[] | null {
  return useSyncExternalStore(subscribe, () => state?.accountUid === accountUid ? state.users : null)
}
export async function setBlocked(accountUid: string, target: BlockTarget, blocked: boolean): Promise<void> {
  await trackWrite(window.morse.setBlockedUser(accountUid, target, blocked))
  await loadBlockedUsers(accountUid).catch(() => [])
}
