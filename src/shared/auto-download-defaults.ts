// #163 (contracts/auto-download.md): the setting's shape and Desktop's defaults, with no imports, so the preferences'
// defaults (model.ts) and the rules (auto-download.ts) read one value.
export type AutoDownloadSource = 'user' | 'group' | 'channel'
export type AutoDownloadKind = 'photo' | 'video' | 'file'
export interface AutoDownloadKindSetting { on: boolean; sources: Record<AutoDownloadSource, boolean>; limit: number }
export type AutoDownloadSettings = Record<AutoDownloadKind, AutoDownloadKindSetting>

// kDefaultMaxSize (data_auto_download.cpp:20): what SetDefaultsForSource gives a photo, a file and — in the contract's
// Desktop column (§4) — a video fetched ahead into the cache (ⓑ; tdesktop's own autoplay limit is 50 MB).
export const autoDownloadDefaultBytes = 8 * 1024 * 1024
// The user's 12-21 choice for videos: 8 MB, from 1:1 and groups, not from channels (as SetDefaultsForSource gives a
// channel's files zero).
// §3 · §4 · §7-5: photos come in from every room, files wait to be pressed. A photo has no bar, so it is held to what a preview
// can keep and to nothing less: 8 MB here took back the 16 MB people had chosen before #163, with no place to choose it again.
export const autoDownloadPhotoMostBytes = 16 * 1024 * 1024
export const autoDownloadSettingsDefaults: AutoDownloadSettings = {
  photo: { on: true, sources: { user: true, group: true, channel: true }, limit: autoDownloadPhotoMostBytes },
  video: { on: true, sources: { user: true, group: true, channel: false }, limit: autoDownloadDefaultBytes },
  file: { on: false, sources: { user: true, group: true, channel: true }, limit: autoDownloadDefaultBytes },
}
