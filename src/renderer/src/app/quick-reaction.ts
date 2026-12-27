// D12 (contracts/quick-reaction.md): the account's quick reaction — read once per account from main (its chatSettings),
// kept here for the message strip and the double click, which need it at once; 👍 until it has been read.
import { useEffect, useState } from 'react'
import { defaultQuickReaction } from '../../../shared/reaction-settings'

const known = new Map<string, string>()
const asked = new Set<string>()
const listeners = new Set<() => void>()
const told = (): void => { for (const listener of listeners) listener() }

export function currentQuickReaction(accountUid: string): string {
  if (!asked.has(accountUid)) {
    asked.add(accountUid)
    void window.morse.quickReaction(accountUid).then(value => { known.set(accountUid, value); told() }, () => { asked.delete(accountUid) })
  }
  return known.get(accountUid) ?? defaultQuickReaction
}
export async function chooseQuickReaction(accountUid: string, emoji: string): Promise<void> {
  await window.morse.setQuickReaction(accountUid, emoji)
  known.set(accountUid, emoji); asked.add(accountUid); told()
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
