import type { MessagePosition } from '../../../shared/model'

// backlog #234: what the pinned bar follows of the history — the message at the visible bottom (tdesktop
// HistoryInner::findViewForPinnedTracking, history_inner_widget.cpp:5877-5899) and the person's own scroll down, which lets go
// of a pressed pin (HistoryWidget::checkLastPinnedClickedIdReset, history_widget.cpp:5310-5313 · :9571-9587). Kept outside
// React state so a scroll tells the bar alone, not the whole history.
export interface PinFollow {
  bottom(): MessagePosition | null
  setBottom(position: MessagePosition | null): void
  subscribe(listener: () => void): () => void
  scrolledDown(): void
  onScrolledDown(listener: () => void): () => void
}

export function createPinFollow(): PinFollow {
  let bottom: MessagePosition | null = null
  const watchers = new Set<() => void>(), downs = new Set<() => void>()
  return {
    bottom: () => bottom,
    setBottom(position) {
      if ((bottom?.id ?? null) === (position?.id ?? null)) return
      bottom = position
      for (const listener of [...watchers]) listener()
    },
    subscribe(listener) { watchers.add(listener); return () => { watchers.delete(listener) } },
    scrolledDown() { for (const listener of [...downs]) listener() },
    onScrolledDown(listener) { downs.add(listener); return () => { downs.delete(listener) } }
  }
}
