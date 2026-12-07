// Self-review 6 F2 (review 08:3x): an inquiry room's place while its list is away. The screen locking (main sends no
// rooms then), a fast user switch or the messages watch failing replaces the rows with a spinner or a notice; the list's
// scroll then clamps to 0 and its scroll event made the end follower (keep-bottom.ts EndFollower) take that empty list as
// «at the end» — so when the rows came back the room went to its end and read what it never showed. Now the room keeps
// where it was read (the top row on screen and how far into it), takes no scroll as the reader's while it has no rows,
// and stands there again when they return — as the chat keeps a held place (history-widget.tsx holdPlace, B184d) and as
// tdesktop restores a history's scroll state (HistoryWidget saves scrollTopItem · scrollTopOffset and restores it).
export interface KeptPlace { id: string; offset: number }
export interface RowBox { id: string; top: number; bottom: number }

// The top row on screen and how far the list's top is into it; null when no row reaches the list's top.
export function placeOnTop(rows: readonly RowBox[], listTop: number): KeptPlace | null {
  const row = rows.find(item => item.bottom > listTop)
  return row ? { id: row.id, offset: listTop - row.top } : null
}

// How far to scroll so that row stands where it was kept.
export function placeShift(place: KeptPlace, rowTop: number, listTop: number): number {
  return rowTop - listTop + place.offset
}
