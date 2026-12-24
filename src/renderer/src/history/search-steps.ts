// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 42f8a36d4),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import type { ShortcutPlatform } from '../../../shared/shortcuts'

// P2 gaps 11-27 second round ⑤: how the in-chat search steps through what it found, as tdesktop's search bar
// (history/view/controls/history_view_compose_search.cpp). Results are newest first; «next» is the older one.

// AutoSearchTimeout (config.h:19): the search starts by itself this long after typing stops (requestSearchDelayed :596-608).
export const autoSearchDelay = 900

// BottomBar (:776-779 next +1 · previous −1; :750-755 previous off at the first, next off at the last) and
// the jump (:1020-1026): stepping past the last found so far searches further back first.
export type SearchStep = { kind: 'go'; index: number } | { kind: 'more' } | { kind: 'none' }
export function searchStep(current: number, way: 1 | -1, loaded: number, more: boolean): SearchStep {
  const next = current + way
  if (next < 1) return { kind: 'none' }
  if (next > loaded) return more && current >= 1 ? { kind: 'more' } : { kind: 'none' }
  return { kind: 'go', index: next }
}
// lng_search_messages_n_of_amount «{n} of {amount}» (:819-831). Morse does not know the total before the search has gone
// through the whole chat, so «+» says more may still be found.
export function searchCounter(current: number, loaded: number, more: boolean): string {
  return current >= 1 && loaded >= 1 ? `${current} / ${loaded}${more ? '+' : ''}` : ''
}
// BottomBar::handleKeyPress (:782-800): F3 next, Shift+F3 previous; on macOS ⌘G next, ⇧⌘G previous.
export function searchStepKey(event: { key: string; shiftKey: boolean; metaKey: boolean; ctrlKey: boolean; altKey: boolean }, platform: ShortcutPlatform): 1 | -1 | 0 {
  if (event.altKey) return 0
  if (event.key === 'F3' && !event.metaKey && !event.ctrlKey) return event.shiftKey ? -1 : 1
  if (platform === 'macOS' && event.metaKey && !event.ctrlKey && event.key.toLowerCase() === 'g') return event.shiftKey ? -1 : 1
  return 0
}
