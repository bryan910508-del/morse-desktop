import { tr } from './i18n'
import type { DialogSummary, Preferences } from './model'

// Data::AutoDownload (data_auto_download.h/.cpp): automatic media download is a limit in bytes, not a
// switch, and Telegram keeps one for each kind of peer a message can come from — Source::User,
// Source::Group, Source::Channel — so a person can leave photos coming from people and hold back the
// ones from busy groups. A limit of zero is off (SetDisabledForSource sets every type to zero).
export type AutoDownloadSource = 'user' | 'group' | 'channel'
// kDefaultMaxSize: SetDefaultsForSource gives Type::Photo this limit for every source.
export const autoDownloadDefaultBytes = 8 * 1024 * 1024
// The sizes this window offers. Telegram's setting is a slider; the steps here are off, a small
// picture, Telegram's own default, and everything a preview can hold (photo-previews maxPreviewBytes).
export const autoDownloadChoices = [0, 1024 * 1024, autoDownloadDefaultBytes, 16 * 1024 * 1024] as const
export type AutoDownloadLimits = Record<AutoDownloadSource, number>
export const autoDownloadDefaults: AutoDownloadLimits = { user: autoDownloadDefaultBytes, group: autoDownloadDefaultBytes, channel: autoDownloadDefaultBytes }

// #163: videos fetched ahead (contracts/auto-download.md §5: up to what can be received, 200 MB). Telegram Desktop gives a
// channel's files zero by default (SetDefaultsForSource), and so does this.
export const autoDownloadVideoChoices = [0, autoDownloadDefaultBytes, 20 * 1024 * 1024, 50 * 1024 * 1024, 100 * 1024 * 1024, 200 * 1024 * 1024] as const
export const autoDownloadVideoDefaults: AutoDownloadLimits = { user: autoDownloadDefaultBytes, group: autoDownloadDefaultBytes, channel: 0 }

// #631: a round video plays by itself, silent, while it is on screen. The phones have one setting for videos, on or off (iOS
// MorseMediaPolicy.autoplayVideosAllowed), and Android takes up to 15 MB by itself on Wi-Fi (MorseAutoDownload.allows); a round
// video lasts a minute at most, which is about that. Off here is off; anything else is at least that. (tdesktop: 50 MB,
// data_auto_download.cpp:96-100.)
export const roundLoopBytes = 15 * 1024 * 1024
export function roundLoopLimit(videos: number): number { return Number.isSafeInteger(videos) && videos > 0 ? Math.max(videos, roundLoopBytes) : 0 }

export function autoDownloadSourceLabel(source: AutoDownloadSource): string {
  return source === 'user' ? tr('개인') : source === 'group' ? tr('그룹', [], 'kind') : tr('채널')
}
export function autoDownloadChoiceLabel(bytes: number): string {
  return bytes === 0 ? tr('받지 않음') : tr('{0} MB까지', [Math.round(bytes / (1024 * 1024))])
}
// SourceFromPeer: a person is User, a chat or a megagroup is Group, anything else is Channel. A
// channel's discussion room is a megagroup, so it counts as a group; a channel's 1:1 inquiry belongs
// to the channel itself.
export function autoDownloadSource(dialog: Pick<DialogSummary, 'kind'> | null, inquiry = false): AutoDownloadSource {
  if (inquiry) return 'channel'
  return dialog?.kind === 'group' ? 'group' : 'user'
}
export function autoDownloadLimit(preferences: Pick<Preferences, 'autoDownloadPhotos'>, source: AutoDownloadSource): number {
  const value = preferences.autoDownloadPhotos[source]
  return Number.isSafeInteger(value) && value > 0 ? value : 0
}
// A stored setting from before the limits: the switch becomes Telegram's defaults, or off everywhere.
export function autoDownloadLimits(raw: unknown): AutoDownloadLimits {
  if (raw === true || raw === undefined) return { ...autoDownloadDefaults }
  if (raw === false) return { user: 0, group: 0, channel: 0 }
  return chosenLimits(raw, autoDownloadChoices, tr('사진 자동 내려받기 설정을 다시 선택해 주세요.'))
}
export function autoDownloadVideoLimits(raw: unknown): AutoDownloadLimits { return chosenLimits(raw, autoDownloadVideoChoices, tr('동영상 자동 내려받기 설정을 다시 선택해 주세요.')) }
// Where photos were turned off before videos had a setting, videos start off too: nobody who said «받지 않음» begins to download.
export function videoLimitsBeside(photos: AutoDownloadLimits): AutoDownloadLimits {
  const limits = { ...autoDownloadVideoDefaults }
  for (const source of ['user', 'group', 'channel'] as const) if (photos[source] === 0) limits[source] = 0
  return limits
}
function chosenLimits(raw: unknown, choices: readonly number[], message: string): AutoDownloadLimits {
  if (!raw || typeof raw !== 'object') throw new Error(message)
  const record = raw as Record<string, unknown>
  const limits = {} as AutoDownloadLimits
  for (const source of ['user', 'group', 'channel'] as const) {
    const value = record[source]
    if (!choices.includes(value as number)) throw new Error(message)
    limits[source] = value as number
  }
  return limits
}
