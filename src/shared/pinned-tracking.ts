import { comparePosition, type MessagePosition } from './model'

// backlog #234 (the user 12-06 17:5x, the three apps' rule = Telegram's): a chat's pins go in the order of their messages —
// both kinds together, whatever order they were pinned in (old records stay as they are) — and the bar follows the scroll.
// tdesktop: the pinned index is in message order (PinnedTracker slice ids); HistoryWidget::updatePinnedViewer
// (history/history_widget.cpp:9529-9569) tracks around the message at the visible bottom and PinnedTracker::
// refreshCurrentFromSlice (history/view/history_view_pinned_tracker.cpp:129-160) shows the nearest pin at or above it.
export function pinsInMessageOrder<T extends { position: MessagePosition | null }>(items: readonly T[]): T[] {
  const placed = items.filter(item => item.position).sort((a, b) => comparePosition(a.position!, b.position!))
  return [...placed, ...items.filter(item => !item.position)]
}

// The index of the pin the bar shows. bottom: the message at the visible bottom (null — none on screen: the last pin, as
// tdesktop's ServerMaxMsgId - 1). clicked: the pin last pressed while it holds — the one before it shows, and after the first,
// the last (history_widget.cpp:9555-9568). No pin at or above: the first. Pins still loading (no position) are passed over.
export function trackedPinIndex(items: readonly { position: MessagePosition | null }[], bottom: MessagePosition | null, clicked: MessagePosition | null): number {
  const placed = items.flatMap((item, index) => item.position ? [{ position: item.position, index }] : [])
  if (!placed.length) return 0
  if (clicked && comparePosition(clicked, placed[0]!.position) <= 0) return placed.at(-1)!.index
  let found = placed[0]!.index
  for (const pin of placed) {
    if ((bottom && comparePosition(pin.position, bottom) > 0) || (clicked && comparePosition(pin.position, clicked) >= 0)) break
    found = pin.index
  }
  return found
}
