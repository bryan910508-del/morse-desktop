// When a room that opens is shown. Its rows are drawn and measured a frame or two after its page comes, and the scroll is put
// right on each frame until then; the room is shown after two — or, where it opens at a row, once that row stands in its place.
// Eight frames at most: a room is not kept hidden for a row that cannot get there.
export const settleFrames = 2, settleFramesMost = 8

export function settleDone(frames: number, inPlace: boolean): boolean {
  return frames >= (inPlace ? settleFrames : settleFramesMost)
}

interface Span { top: number; bottom: number }
// `distance`: the row's end that far above the view's end (a left place); null: the row's start at the view's top (the first
// unread), or as near as the end of the list lets it. A row not drawn yet is nowhere.
export function rowInPlace(row: Span | null, view: Span, distance: number | null, atEnd: boolean): boolean {
  if (!row) return false
  if (distance !== null) return Math.abs(view.bottom - row.bottom - distance) <= 1
  return Math.abs(row.top - view.top) <= 1 || atEnd
}
