import { tr } from './i18n'
import type { DialogSummary } from './model'

// Data::AutoDownload (data_auto_download.h/.cpp): automatic media download keeps one limit for each kind of peer a
// message can come from — Source::User, Source::Group, Source::Channel — and each type of media. The three apps' contract
// (contracts/auto-download.md, backlog #163, review 12-02 16:2x) draws it alike everywhere: for each kind (photo · video ·
// file), whether it comes in, from which rooms, and for videos and files up to what size. Desktop knows no network, as
// tdesktop keeps none (data_auto_download.h:20-38): a kind is on or off and has one limit (contract §11 Desktop ⓐ).
import { autoDownloadDefaultBytes, autoDownloadPhotoMostBytes, autoDownloadSettingsDefaults, type AutoDownloadKind, type AutoDownloadSettings, type AutoDownloadSource } from './auto-download-defaults'
export { autoDownloadDefaultBytes, autoDownloadPhotoMostBytes, autoDownloadSettingsDefaults }
export type { AutoDownloadKind, AutoDownloadKindSetting, AutoDownloadSettings, AutoDownloadSource } from './auto-download-defaults'
export const autoDownloadSources: readonly AutoDownloadSource[] = ['user', 'group', 'channel']
export const autoDownloadKinds: readonly AutoDownloadKind[] = ['photo', 'video', 'file']

const MB = 1024 * 1024
// The bar's steps (§5), the same in the three apps; 200 MB is the largest received video.
export const autoDownloadSizeSteps: readonly number[] = [512 * 1024, MB, 2 * MB, 3 * MB, 5 * MB, 10 * MB, 15 * MB, 20 * MB, 50 * MB, 100 * MB, 200 * MB]
const copy = (value: AutoDownloadSettings): AutoDownloadSettings => ({
  photo: { ...value.photo, sources: { ...value.photo.sources } }, video: { ...value.video, sources: { ...value.video.sources } }, file: { ...value.file, sources: { ...value.file.sources } } })

// #631: a round video plays by itself, silent, while it is on screen. The phones have one setting for videos, on or off (iOS
// MorseMediaPolicy.autoplayVideosAllowed), and Android takes up to 15 MB by itself on Wi-Fi (MorseAutoDownload.allows); a round
// video lasts a minute at most, which is about that. Off here is off; anything else is at least that. (tdesktop: 50 MB,
// data_auto_download.cpp:96-100.)
export const roundLoopBytes = 15 * 1024 * 1024
export function roundLoopLimit(videos: number): number { return Number.isSafeInteger(videos) && videos > 0 ? Math.max(videos, roundLoopBytes) : 0 }

export function autoDownloadSourceLabel(source: AutoDownloadSource): string {
  return source === 'user' ? tr('개인 대화', [], 'notify') : source === 'group' ? tr('그룹', [], 'notify') : tr('채널', [], 'notify')
}
export function autoDownloadKindLabel(kind: AutoDownloadKind): string {
  return kind === 'photo' ? tr('사진') : kind === 'video' ? tr('영상') : tr('파일')
}
export function autoDownloadSizeLabel(bytes: number): string {
  return bytes < MB ? `${Math.round(bytes / 1024)} KB` : `${Math.round(bytes / MB * 10) / 10} MB`
}
// SourceFromPeer: a person is User, a chat or a megagroup is Group, anything else is Channel. A channel's discussion room
// is a megagroup, so it counts as a group; a channel's 1:1 inquiry belongs to the channel itself (§6).
export function autoDownloadSource(dialog: Pick<DialogSummary, 'kind'> | null, inquiry = false): AutoDownloadSource {
  if (inquiry) return 'channel'
  return dialog?.kind === 'group' ? 'group' : 'user'
}
// The contract's judgment (§7) in Desktop's form: off, or a room of a kind left out, holds it back; a photo comes; a video
// or a file comes when its size is known and within the limit.
export function autoDownloadAllows(settings: AutoDownloadSettings, kind: AutoDownloadKind, source: AutoDownloadSource, size?: number): boolean {
  const setting = settings[kind]
  if (!setting.on || !setting.sources[source]) return false
  if (kind === 'photo') return true
  return typeof size === 'number' && size > 0 && size <= setting.limit
}
// What the photo paths weigh a picture against (Data::AutoDownload's bytes for the peer's source): all a preview can keep
// when photos come from this kind of room, zero (off, SetDisabledForSource) when they do not.
export function autoDownloadPhotoBytes(settings: AutoDownloadSettings, source: AutoDownloadSource): number {
  return autoDownloadAllows(settings, 'photo', source) ? settings.photo.limit : 0
}
// The same for a video fetched ahead (videos-ahead.ts): up to what size, or zero when none comes from this kind of room.
export function autoDownloadVideoBytes(settings: AutoDownloadSettings, source: AutoDownloadSource): number {
  return settings.video.on && settings.video.sources[source] ? settings.video.limit : 0
}

const refused = (): Error => new Error(tr('자동 미디어 다운로드 설정을 다시 선택해 주세요.'))
// A stored or sent setting, read strictly; a limit off the bar is the kind's default (§5), as Android reads one.
export function autoDownloadSettings(raw: unknown): AutoDownloadSettings {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw refused()
  const record = raw as Record<string, unknown>, result = copy(autoDownloadSettingsDefaults)
  for (const kind of autoDownloadKinds) {
    const value = record[kind]
    if (!value || typeof value !== 'object') throw refused()
    const { on, sources, limit } = value as Record<string, unknown>
    if (typeof on !== 'boolean' || !sources || typeof sources !== 'object') throw refused()
    for (const source of autoDownloadSources) {
      const allowed = (sources as Record<string, unknown>)[source]
      if (typeof allowed !== 'boolean') throw refused()
      result[kind].sources[source] = allowed
    }
    result[kind].on = on
    if (kind !== 'photo' && typeof limit === 'number' && autoDownloadSizeSteps.includes(limit)) result[kind].limit = limit
  }
  return result
}
// ⓒ: the photo setting people already have — a size per source, or before it a switch — becomes the switches it meant:
// zero off, any size on. Every source at zero is the kind off, its rooms kept for when it comes back on. Files start at
// their defaults. Videos: 2-18 kept a size per source beside the photos' (`autoDownloadVideos`) — the switches it meant,
// under the smallest size chosen, so nothing larger than was chosen for a room comes into it. Where they had no setting,
// they start off wherever photos were off: nobody who said «받지 않음» begins to download (12-21).
export function autoDownloadFromPhotos(raw: unknown, videos?: unknown): AutoDownloadSettings {
  const result = photosBefore(raw)
  if (videos === undefined) {
    if (!result.photo.on) result.video.on = false
    for (const source of autoDownloadSources) if (!result.photo.sources[source]) result.video.sources[source] = false
    return result
  }
  if (!videos || typeof videos !== 'object') throw refused()
  const sizes = autoDownloadSources.map(source => (videos as Record<string, unknown>)[source])
  if (sizes.some(size => typeof size !== 'number' || !Number.isSafeInteger(size) || size < 0)) throw refused()
  const chosen = (sizes as number[]).filter(size => size > 0)
  if (!chosen.length) { result.video.on = false; return result }
  autoDownloadSources.forEach((source, index) => { result.video.sources[source] = (sizes[index] as number) > 0 })
  const least = Math.min(...chosen)
  if (autoDownloadSizeSteps.includes(least)) result.video.limit = least
  return result
}
function photosBefore(raw: unknown): AutoDownloadSettings {
  const result = copy(autoDownloadSettingsDefaults)
  if (raw === true || raw === undefined) return result
  if (raw === false) { result.photo.on = false; return result }
  if (!raw || typeof raw !== 'object') throw refused()
  const record = raw as Record<string, unknown>
  const sizes = autoDownloadSources.map(source => record[source])
  if (sizes.some(size => typeof size !== 'number' || !Number.isSafeInteger(size) || size < 0)) throw refused()
  if (sizes.every(size => size === 0)) { result.photo.on = false; return result }
  autoDownloadSources.forEach((source, index) => { result.photo.sources[source] = (sizes[index] as number) > 0 })
  return result
}
// ⓒ on the way in (settings.ts, as migrateCloseToTray): a settings file from before #163 keeps `autoDownloadPhotos`, a key
// the preferences no longer have (2-18's `autoDownloadVideos` with it) — read once into `autoDownload`. An old value that cannot be read is the defaults, not a
// settings file the app cannot open; once `autoDownload` is there it wins and the old key is left behind.
export function migrateAutoDownload(stored: Record<string, unknown>): Record<string, unknown> {
  const { autoDownloadPhotos, autoDownloadVideos, ...rest } = stored
  if ('autoDownload' in stored || !('autoDownloadPhotos' in stored || 'autoDownloadVideos' in stored)) return rest
  try { return { ...rest, autoDownload: autoDownloadFromPhotos(autoDownloadPhotos, autoDownloadVideos) } } catch { return rest }
}
