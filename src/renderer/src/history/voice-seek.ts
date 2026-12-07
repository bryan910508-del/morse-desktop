// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 42f8a36d4),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.

// P2 gaps 11-27 second round ⑨: where a press on a voice message's waveform seeks to — the share of the waveform's width
// from its left edge, held to 0…1, as tdesktop's (point.x() - nameleft) / namewidth clamped
// (history/view/media/history_view_document.cpp:1395-1398 · :1483-1487).
export function waveSeekFraction(x: number, box: { left: number; width: number }): number {
  if (!(box.width > 0)) return 0
  return Math.min(1, Math.max(0, (x - box.left) / box.width))
}
