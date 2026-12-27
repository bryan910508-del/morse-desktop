import type { AutoDownloadSettings, AutoDownloadSource } from '../../shared/auto-download'
import { autoDownloadPhotoBytes } from '../../shared/auto-download'

// B360: the person's automatic download limits, reached by a loader through the account's credentials — as every loader
// reaches the account's file cache (mediaCacheFor) and tdesktop's loaders read Core::App().settings().autoDownload().
// The session registers how to read them now (the preferences can change while it runs).
const limits = new WeakMap<object, () => AutoDownloadSettings>()
export function registerAutoDownload(credentials: object, read: () => AutoDownloadSettings): void { limits.set(credentials, read) }
// Bytes a photo from this source may take, 0 when off (#163: photos on and this kind of room among theirs); `fallback`
// where no account registered (a loader used on its own).
export function autoDownloadFor(credentials: object, source: AutoDownloadSource, fallback: number): number {
  const read = limits.get(credentials)
  if (!read) return fallback
  try { return autoDownloadPhotoBytes(read(), source) } catch { return fallback }
}
