// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 42f8a36d4),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import { tr } from './i18n'

// gaps-3 #10: «알림 끄기» for a while, as tdesktop's mute menu offers periods (menu/menu_mute.cpp FillMuteMenu :305-374) and
// the phones write them — iOS MorseNotifySettings.MuteFor (an hour, 8 hours, a day, a week, :329-344), muteUntil = now +
// its length (:348-355); none given is for ever (0x7fffffff, iOS muteForever · Android MUTE_FOREVER).
export const muteForChoices: { seconds: number; label: string }[] = [
  { seconds: 3600, label: tr('1시간') }, { seconds: 8 * 3600, label: tr('8시간') }, { seconds: 24 * 3600, label: tr('1일') }, { seconds: 7 * 24 * 3600, label: tr('7일') }
]
const forever = 0x7fffffff
export function muteUntilFor(seconds: number | undefined, nowSeconds: number): number {
  return seconds === undefined ? forever : Math.min(forever, Math.floor(nowSeconds) + seconds)
}
export function validMuteFor(value: unknown): value is number { return typeof value === 'number' && muteForChoices.some(choice => choice.seconds === value) }
