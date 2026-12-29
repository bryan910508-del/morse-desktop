// contracts/1191 «덧» (review 12-28 11:27, the same in the three apps): what was written in a box that makes a message — a poll, an event — stays the
// room's while the app runs. A lock, another account or a notification of another room closes the box; pressed again in that room it is as it was left.
// In memory alone: nothing is on the disk, in a record or on the server. Sent or thrown away it goes, and with its account (account-window-values.ts).
const left = new Map<string, unknown>()
const keyOf = (accountUid: string, room: string): string => JSON.stringify([accountUid, room])
export interface UnsentBox<T> { readonly value: T | null; keep(value: T | null): void }
export function unsentBox<T>(accountUid: string, kind: 'poll' | 'event', chatId: string): UnsentBox<T> {
  const key = `${kind} ${keyOf(accountUid, chatId)}`
  return { get value() { return (left.get(key) as T | undefined) ?? null }, keep(value) { if (value === null) left.delete(key); else left.set(key, value) } }
}
export function forgetUnsentBoxes(accountUid: string): void {
  for (const key of [...left.keys()]) if ((JSON.parse(key.slice(key.indexOf(' ') + 1)) as string[])[0] === accountUid) left.delete(key)
}
