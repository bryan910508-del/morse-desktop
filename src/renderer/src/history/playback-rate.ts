// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 42f8a36d4),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.

// P2 gaps 11-27 second round ⑧: the voice message speed set in the player bar stays for the next message, the next chat
// and the next start, as tdesktop's voicePlaybackSpeed (core/core_settings.cpp:445 · :1150-1157, set from the bar at
// media/player/media_player_widget.cpp:501-509, used for every voice message at media_player_instance.cpp:66-75). One
// value for the app on this device; a window with no storage plays at 1× and keeps the speed while it lives.
export const playbackRates = [1, 1.5, 2] as const
const storageKey = 'morse.voicePlaybackRate'

export function keptPlaybackRate(raw: string | null): number {
  const value = raw === null || raw === '' ? Number.NaN : Number(raw)
  return (playbackRates as readonly number[]).includes(value) ? value : 1
}
export function nextPlaybackRate(rate: number): number {
  return playbackRates[(playbackRates.indexOf(rate as typeof playbackRates[number]) + 1) % playbackRates.length]!
}
export function readPlaybackRate(): number {
  try { return keptPlaybackRate(localStorage.getItem(storageKey)) } catch { return 1 }
}
export function keepPlaybackRate(rate: number): void {
  try { if (rate === 1) localStorage.removeItem(storageKey); else localStorage.setItem(storageKey, String(rate)) } catch { /* kept while this window lives */ }
}
