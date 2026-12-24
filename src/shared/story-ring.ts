// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 42f8a36d4),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.

// gaps-3 #9: the story ring of a chat row's picture, as tdesktop's PaintOutlineSegments (ui/effects/outline_segments.cpp
// :12-70) draws it — one segment a story, at most kOutlineSegmentsMax 50 (outline_segments.h:12), a gap of 10° between
// (160 of Qt's 1/16°) that shrinks to 360 / (count × 1.1) when there are many, the segments painted from the top going
// counter-clockwise starting from the last of tdesktop's list — the unread ones, which dialogs_row.cpp:563-569 puts after
// the read. Degrees here count counter-clockwise from the top.
export const storyRingSegmentsMax = 50
export interface StoryArc { from: number; to: number; unseen: boolean }
export function storyRingArcs(count: number, unseen: number): StoryArc[] {
  const n = Math.min(Math.max(0, Math.floor(count)), storyRingSegmentsMax)
  if (!n) return []
  const fresh = Math.min(Math.max(0, Math.floor(unseen)), n)
  if (n === 1) return [{ from: 0, to: 360, unseen: fresh > 0 }]
  const small = 10, separator = 360 > 1.1 * small * n ? small : 360 / (n * 1.1)
  const length = (360 - separator * n) / n
  const arcs: StoryArc[] = []
  let start = separator / 2
  for (let i = 0; i < n; i++) { arcs.push({ from: start, to: start + length, unseen: i < fresh }); start += length + separator }
  return arcs
}
