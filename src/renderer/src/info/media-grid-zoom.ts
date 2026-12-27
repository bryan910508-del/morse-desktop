// P2 gaps-7 #8 (tdesktop Info::Media::ListZoom, info/media/info_media_grid_zoom.cpp:21-22 · :106-117 · :177-213 and
// info_media_widget.cpp:153-156 @42f8a36d4): Ctrl/⌘+wheel — or a trackpad pinch, which arrives as one — makes the shared
// media grid's cells larger (fewer columns) or smaller (more), a whole wheel step (120) at a time, within bounds; the
// choice is this device's (Core::Settings mediaGridZoomStep), kept in its browser storage.
export const gridColumnsDefault = 3
export const gridColumnsLargest = 2
export const gridColumnsSmallest = 5
const storageKey = 'morse.sharedMediaColumns'
const wheelStep = 120
export function nextGridColumns(columns: number, direction: 1 | -1): number {
  return Math.min(gridColumnsSmallest, Math.max(gridColumnsLargest, columns - direction))
}
// Wheel deltas gathered until a whole step: 1 zooms in (the wheel up), -1 out, 0 not yet.
export class ZoomWheel {
  private gathered = 0
  push(deltaY: number): 0 | 1 | -1 {
    this.gathered += deltaY
    if (Math.abs(this.gathered) < wheelStep) return 0
    const direction = this.gathered < 0 ? 1 : -1
    this.gathered = 0
    return direction
  }
}
type Read = Pick<Storage, 'getItem'>
type Write = Pick<Storage, 'setItem'>
export function readGridColumns(storage: Read | null): number {
  try {
    const value = Number(storage?.getItem(storageKey))
    return Number.isInteger(value) && value >= gridColumnsLargest && value <= gridColumnsSmallest ? value : gridColumnsDefault
  } catch { return gridColumnsDefault }
}
export function saveGridColumns(storage: Write | null, columns: number): void {
  try { storage?.setItem(storageKey, String(columns)) } catch { /* kept while the window lives */ }
}
export const gridStore = (): (Read & Write) | null => { try { return typeof localStorage === 'undefined' ? null : localStorage } catch { return null } }
