// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 42f8a36d4),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import { tr } from '../../../shared/i18n'

// P2 gaps 11-27 second round ⑧: the voice message speed set in the player bar stays for the next message, the next chat
// and the next start, as tdesktop's voicePlaybackSpeed (core/core_settings.cpp:445 · :1150-1157, set from the bar at
// media/player/media_player_widget.cpp:501-509, used for every voice message at media_player_instance.cpp:66-75). One
// value for the app on this device; a window with no storage plays at 1× and keeps the speed while it lives.
// #81 ⓑ on kept: the speeds of tdesktop's menu (FillSpeedMenu, media/player/media_player_dropdown.cpp:216-246), each with
// its name (lng_voice_speed_slow · normal · medium · fast · very_fast · super_fast). Kept as before, under the same key, so
// a 1.5× or 2× set by an older build reads as it was.
export const playbackRates = [0.5, 1, 1.2, 1.5, 1.7, 2] as const
export const playbackRateNames: { rate: number; label: string }[] = [
  { rate: 0.5, label: tr('느리게') }, { rate: 1, label: tr('보통') }, { rate: 1.2, label: tr('조금 빠르게') },
  { rate: 1.5, label: tr('빠르게') }, { rate: 1.7, label: tr('더 빠르게') }, { rate: 2, label: tr('아주 빠르게') }
]
// A click steps 1× → 1.5× → 2× → 1× from the step at or just above the speed (Telegram-Android FragmentContextView
// toggleSpeeds :870 · :890-905, a 0.1 slack; Android ChatPlaybackRates.next), so a speed from the menu moves on.
const steps = [1, 1.5, 2] as const
const storageKey = 'morse.voicePlaybackRate'

export function keptPlaybackRate(raw: string | null): number {
  const value = raw === null || raw === '' ? Number.NaN : Number(raw)
  return (playbackRates as readonly number[]).includes(value) ? value : 1
}
export function nextPlaybackRate(rate: number): number {
  const index = steps.findIndex(step => rate - 0.1 <= step)
  return steps[(index + 1) % steps.length]!
}
// «1×», «1.5×», «0.5×»: no trailing zero.
export const playbackRateText = (rate: number): string => `${Number(rate.toFixed(1))}×`
export function readPlaybackRate(): number {
  try { return keptPlaybackRate(localStorage.getItem(storageKey)) } catch { return 1 }
}
export function keepPlaybackRate(rate: number): void {
  try { if (rate === 1) localStorage.removeItem(storageKey); else localStorage.setItem(storageKey, String(rate)) } catch { /* kept while this window lives */ }
}
