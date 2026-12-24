import { albumMosaic } from '../history/album-mosaic'

// The pictures as they are laid out: several in the album's own mosaic (what the chat draws an album by), one alone by its shape. One is
// drawn no taller than the box is wide (tdesktop's single preview, too, has its own height: attach_abstract_single_media_preview.cpp:142-155),
// and a very long or tall one stays wide enough for its buttons.
export function postMediaLayout(items: readonly { width?: number; height?: number }[]): { ratio: number; tiles: { left: number; top: number; width: number; height: number }[] } {
  const sizes = items.map(item => item.width && item.height ? { width: item.width, height: item.height } : { width: 16, height: 9 })
  if (sizes.length === 1) return { ratio: Math.min(5, Math.max(1 / 3, sizes[0]!.width / sizes[0]!.height)), tiles: [{ left: 0, top: 0, width: 100, height: 100 }] }
  const mosaic = albumMosaic(sizes.length, { imageWidthsPx: sizes.map(size => size.width), imageHeightsPx: sizes.map(size => size.height) })
  return { ratio: mosaic.width / mosaic.height, tiles: mosaic.tiles }
}

// Where the emoji go: over the button or under it, whichever has more room, inside the window.
export function emojiPlace(button: { top: number; bottom: number; right: number }, view: { width: number; height: number }): { left: number; top: number; width: number; height: number } {
  const over = button.top - 16, under = view.height - button.bottom - 16, width = Math.min(360, view.width - 16), height = Math.max(160, Math.min(380, Math.max(over, under)))
  return { left: Math.max(8, Math.min(button.right - width, view.width - width - 8)), top: Math.max(8, over >= under ? button.top - 8 - height : button.bottom + 8), width, height }
}
