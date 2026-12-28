import { MoreHorizontal } from 'lucide-react'
import { onMessageText } from '../history/text-point'
import { pointFor } from '../ui/popup-menu'
import { tr } from '../../../shared/i18n'

// #927 C17 (review 12-25): a double press on a channel post's empty room likes it — tdesktop runs a double press's quick action beside the text only, a press
// on a word picks the word (B287, history/text-point.ts). Not on its picture, which one press opens, nor on its name, its time or a line about its edit.
export function onPostBlank(target: EventTarget | null, x: number, y: number, doc?: Pick<Document, 'caretRangeFromPoint' | 'createRange'>): boolean {
  const element = target as Element | null
  if (!element || typeof element.closest !== 'function') return false
  return !element.closest('.channel-post-media, .channel-post-author, time, .channel-post-edited, .channel-post-edit') && !onMessageText(element, x, y, doc)
}

// A comment pressed twice is answered (P2 gaps-9 #4), beside its words only, as a message is: a word pressed twice is chosen.
export function onCommentBlank(target: EventTarget | null, x: number, y: number, doc?: Pick<Document, 'caretRangeFromPoint' | 'createRange'>): boolean { return !onMessageText(target, x, y, doc) }

// #898 (review 12-25): a post's and a comment's menu opened with the right button only. This opens it from the keyboard and to a screen reader; it is drawn
// only while the keyboard is on it (channels.css .channel-more), so with a mouse the screen is as it was.
export function MoreButton({ onMenu }: { onMenu(point: { x: number; y: number }): void }) {
  return <button type="button" className="channel-more" aria-label={tr('더 보기', [], 'menu')} aria-haspopup="menu" onClick={event => onMenu(pointFor(event, event.currentTarget))}><MoreHorizontal size={18} /></button>
}
