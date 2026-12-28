// D12 (contracts/quick-reaction.md): the account's quick reaction — what it chose is read once per account from main (its
// chatSettings) and kept on this device, for the message strip and the double click, which need it at once and offline
// (Telegram Android keeps it on the device too, MediaDataController.java:8868 @4a0740dc2).
// #925 (§7): with nothing chosen it is the reaction this account left last on this device, in a key of its own (the strip's
// «recent» record is not taken over, so the first one is ❤️ for everyone).
import { useEffect, useState } from 'react'
import { quickReactionOf, quickReactionValue } from '../../../shared/reaction-settings'

const asked = new Map<string, Promise<void>>()
const listeners = new Set<() => void>()
const told = (): void => { for (const listener of listeners) listener() }
const lastKey = (accountUid: string): string => `morse.quickReaction.recent.${accountUid}`
const chosenKey = (accountUid: string): string => `morse.quickReaction.chosen.${accountUid}`
const kept = (key: string): string | null => { try { return localStorage.getItem(key) } catch { return null } }
const keep = (key: string, value: string): void => { try { localStorage.setItem(key, value) } catch { /* asked again at the next start */ } }
const known = new Map<string, string | null>()
const readWait = 1_500

function chosen(accountUid: string, emoji: string | null): void { known.set(accountUid, emoji); keep(chosenKey(accountUid), emoji ?? ''); told() }
function read(accountUid: string): Promise<void> {
  const under = asked.get(accountUid)
  if (under) return under
  const asking: Promise<void> = window.morse.quickReaction(accountUid).then(
    value => { if (asked.get(accountUid) === asking) chosen(accountUid, value) },
    () => { if (asked.get(accountUid) === asking) asked.delete(accountUid) })
  asked.set(accountUid, asking)
  return asking
}
// What the account chose; null = none, undefined = not read yet.
export function chosenQuickReaction(accountUid: string): string | null | undefined {
  if (known.has(accountUid)) return known.get(accountUid)
  const stored = kept(chosenKey(accountUid))
  return stored === null ? undefined : quickReactionValue(stored)
}
export function currentQuickReaction(accountUid: string): string {
  void read(accountUid)
  return quickReactionOf(chosenQuickReaction(accountUid) ?? null, quickReactionValue(kept(lastKey(accountUid))))
}
// The double click: a choice not read yet is waited for, a moment only, so the chosen one goes and not another.
export async function quickReactionNow(accountUid: string): Promise<string> {
  if (chosenQuickReaction(accountUid) === undefined) {
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([read(accountUid), new Promise<void>(resolve => { timer = setTimeout(resolve, readWait) })])
    clearTimeout(timer)
  }
  return currentQuickReaction(accountUid)
}
export async function chooseQuickReaction(accountUid: string, emoji: string | null): Promise<void> {
  await window.morse.setQuickReaction(accountUid, emoji)
  asked.set(accountUid, Promise.resolve()); chosen(accountUid, emoji)
}
// A reaction this account added (never one taken off); it stays on this device, a secret chat's too.
export function rememberReaction(accountUid: string, emoji: string): void {
  if (quickReactionValue(emoji) === null) return
  keep(lastKey(accountUid), emoji)
  told()
}
// The account left this Desktop for good (account-window-values.ts).
export function forgetQuickReaction(accountUid: string): void {
  known.delete(accountUid); asked.delete(accountUid)
  try { localStorage.removeItem(lastKey(accountUid)); localStorage.removeItem(chosenKey(accountUid)) } catch { /* nothing kept */ }
}
export function useQuickReaction(accountUid: string): string {
  const [, redraw] = useState(0)
  useEffect(() => {
    const listener = (): void => redraw(value => value + 1)
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  }, [])
  return currentQuickReaction(accountUid)
}
