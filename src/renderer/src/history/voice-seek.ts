// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 42f8a36d4),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.

// P2 gaps 11-27 second round ⑨: where a press on a voice message's waveform seeks to — the share of the waveform's width
// from its left edge, held to 0…1, as tdesktop's (point.x() - nameleft) / namewidth clamped
// (history/view/media/history_view_document.cpp:1395-1398 · :1483-1487).
// P2 gaps-30 ★1 (tdesktop history_view_document.cpp:1676-1703 → history_view_file.cpp:86 FormatPlayedText): a voice
// message in the player — playing, or paused there — reads «played / full»; any other reads its full length.
export function voiceBubbleTime(inPlayer: boolean, played: number, length: number, format: (seconds: number) => string): string {
  return inPlayer ? `${format(Math.floor(Math.max(0, played)))} / ${format(length)}` : format(length)
}
// #927 C9 (tdesktop history_view_document.cpp:1584-1595 @be80088b6: beside a voice message's button the row is `_openl` as well, but for the waveform
// of the one in the player, :1494-1520; the phones' waveform plays since 12-25): whether a press there plays it.
export function voiceBodyPlays(voice: { available: boolean; seekable: boolean; loading: boolean }): boolean {
  return voice.available && !voice.seekable && !voice.loading
}
export function waveSeekFraction(x: number, box: { left: number; width: number }): number {
  if (!(box.width > 0)) return 0
  return Math.min(1, Math.max(0, (x - box.left) / box.width))
}
