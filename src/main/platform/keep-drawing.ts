import type { BrowserWindow } from 'electron'

// #778: a covered or hidden window's page is drawn and timed less often. Two things need it to go on: a video message, recorded from
// what is drawn (#754), and the viewer, a window of its own that the chat window's page draws (#516). They may overlap in either
// order, so each says only its own reason, and the page is slowed again when none is left. Nothing else sets this value.
export type DrawingReason = 'record' | 'viewer'
type Kept = Pick<BrowserWindow, 'isDestroyed' | 'webContents'>
const reasons = new WeakMap<Kept, Set<DrawingReason>>()
export function keepDrawing(window: Kept, reason: DrawingReason, on: boolean): void {
  if (window.isDestroyed()) return
  const held = reasons.get(window) ?? new Set<DrawingReason>(), before = held.size > 0
  reasons.set(window, held)
  if (on) held.add(reason); else held.delete(reason)
  if (held.size > 0 !== before) window.webContents.setBackgroundThrottling(before)
}
