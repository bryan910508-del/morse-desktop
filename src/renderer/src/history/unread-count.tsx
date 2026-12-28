import { useId } from 'react'
import type { ChatMessage } from '../../../shared/model'
import type { UnreadTally } from '../../../shared/read-by'
import { readCursor } from '../../../shared/read-receipts'
import { tr } from '../../../shared/i18n'

// #933: what a row is given for the number of those who have not read it (shared/read-by.ts unreadTally) — a number only, so memo draws again the rows whose
// number changed and no other. #906: a message kept for this account alone looks as one nobody has read yet.
export function messageUnread(tally: UnreadTally | null, message: ChatMessage, own: boolean): number {
  if (!tally || !own || !message.serverConfirmed || !message.readEligible || message.system) return 0
  return message.held ? tally.others : tally.unread(readCursor(message.position))
}

// The pill's width by its digits, and what it takes of the date line with the gap after it (history.css .bubble-meta gap). The most a row makes room for is
// two digits (a group of up to 100).
export const unreadPillWidth = (count: number): number => count > 9 ? 22 : 16
export const unreadPillTakes = (count: number): number => count > 0 ? unreadPillWidth(count) + 3 : 0
export const unreadMost = 99

// Contract §7-3: the pill is the time's colour and its number is cut out of it, so it shows what is behind — the bubble, or the time's own dark pill on a picture.
// As tall as the tick beside it (15), so the date line is as high with it as without.
export function UnreadPill({ count }: { count: number }) {
  const id = `unread-${useId().replace(/[^A-Za-z0-9_-]/g, '')}`, width = unreadPillWidth(count)
  return <svg className="bubble-unread" width={width} height={15} viewBox={`0 0 ${width} 15`} role="img" aria-label={tr('안 읽은 사람 {0}명', [count])}>
    <title>{tr('안 읽은 사람 {0}명', [count])}</title>
    <mask id={id}><rect width={width} height={15} fill="#fff" /><text x={width / 2} y={11.5} textAnchor="middle" fill="#000">{count}</text></mask>
    <rect width={width} height={15} rx={7.5} fill="currentColor" mask={`url(#${id})`} />
  </svg>
}
