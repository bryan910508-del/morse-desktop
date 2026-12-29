// #1166 (contracts/1166-recently-deleted-chats.md): the 1:1s deleted «for me only» that can be had back within seven days. Their names, their photos and the days
// left are all that is shown of them: what was written is read once the chat is back.
import { identifier } from './validation'

// until: when it goes for good, in the server's milliseconds. both (#1182): it was deleted for everyone, and comes back to everyone; cleared: its history was,
// the chat staying in the list. The room of one's own has this account for its other side.
export interface RecentlyDeletedChat { chatId: string; peerUid: string; title: string; until: number; both?: true; cleared?: true }
export const recentlyDeletedMost = 100
const day = 24 * 60 * 60 * 1000
// Rounded up: the last day is one day left. 0: gone.
export const daysLeft = (until: number, now: number): number => Math.max(0, Math.ceil((until - now) / day))
// When what is shown of these rows is next another: a row's day ends, or the row does. Null without a row.
export function nextDayChange(rows: readonly { until: number }[], now: number): number | null {
  const left = rows.filter(row => row.until > now).map(row => (row.until - now) % day || day)
  return left.length ? Math.min(...left) : null
}
export function forgetChatsRequest(raw: unknown): string[] {
  if (!Array.isArray(raw) || !raw.length) throw new Error('Invalid request')
  return [...new Set(raw.map(identifier))]
}
