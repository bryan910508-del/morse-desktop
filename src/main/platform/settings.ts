import { mkdir, open, readFile, rename, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { Rectangle } from 'electron'
import { defaultPreferences, type Preferences } from '../../shared/model'
import { object, preferencePatch } from '../../shared/validation'
import { backgroundImageInfo, maxBackgroundPhotoBytes } from '../../shared/background-photo-bytes'
import { tr } from '../../shared/i18n'
import { migrateCloseToTray } from '../../shared/close-to-tray'
import { isChatThemeId, type ChatThemeId } from '../../shared/chat-themes'

export interface SavedWindow extends Rectangle { maximized?: boolean }
// trayHintSeen: B374, the Windows balloon «still running here» was shown once (tdesktop cSeenTrayTooltip).
// trayFlashRemembered: B378, the tray's «off» turned the flash off with the notifications and gives it back with them
// (tdesktop rememberedFlashBounceNotifyFromTray, tray.cpp:156-200).
interface Settings { version: 1; preferences: Preferences; window?: SavedWindow; backgroundPhoto?: { id: string; data: string }; trayHintSeen?: true; trayFlashRemembered?: true }

// Chat themes (user 12-06 21:4x «권장대로», (a); the three apps' rule — review 21:4x 덧, contracts/chat-themes-decisions.md):
// the first time this version runs, one who used the app before keeps «클래식» and only a new install starts on «구름».
// Used before = the settings file is there from before, or an account or saved session is kept on this device (the
// credential vault's list or the old single-account file, credential-vault.ts:54, or an account's local data). Only
// whether they are there is looked at; nothing is opened. The vault itself is opened later (index.ts), so not asked.
// A theme key alone cannot tell it here: every write of this file writes every preference (commit below).
async function usedBefore(directory: string): Promise<boolean> {
  for (const place of [join(directory, 'credentials', 'accounts.json'), join(directory, 'credentials', 'desktop-credential.bin'), join(directory, 'accounts')]) {
    if (await stat(place).then(() => true, () => false)) return true
  }
  return false
}

// One writer serializes preference and geometry changes. No account secrets live here.
export class SettingsStore {
  private value: Settings = { version: 1, preferences: { ...defaultPreferences } }
  private tail: Promise<unknown> = Promise.resolve()
  private readonly path: string
  constructor(private readonly directory: string) { this.path = join(directory, 'preferences.json') }

  async load(): Promise<void> {
    await mkdir(this.directory, { recursive: true, mode: 0o700 })
    let decided: { raw: Record<string, unknown>; theme: ChatThemeId } | null = null
    try {
      const raw = object(JSON.parse(await readFile(this.path, 'utf8')))
      if (raw.version !== 1) throw new Error(tr('지원하지 않는 설정 파일입니다.'))
      // A file written by another version may hold a setting this one no longer has (and the next one may add some):
      // what is not known is left behind, as every value that is known is still checked. Refusing the whole file would
      // keep the app from opening at all.
      const stored = migrateCloseToTray(raw.preferences === undefined ? {} : object(raw.preferences))
      // A theme a later version added is read as the default here, not as a file to refuse (and is not written over).
      const known = Object.entries(stored).filter(([key, value]) => key in defaultPreferences && (key !== 'chatTheme' || isChatThemeId(value)))
      const preferences = { ...defaultPreferences, ...preferencePatch(Object.fromEntries(known)) }
      if (stored.chatTheme === undefined) { preferences.chatTheme = 'classic'; decided = { raw, theme: 'classic' } }
      const window = raw.window ? object(raw.window) : undefined
      if (window && !['x', 'y', 'width', 'height'].every(key => typeof window[key] === 'number' && Number.isFinite(window[key]))) {
        throw new Error(tr('저장된 창 위치를 읽을 수 없습니다.'))
      }
      if (window && window.maximized !== undefined && typeof window.maximized !== 'boolean') throw new Error(tr('저장된 창 상태를 읽을 수 없습니다.'))
      let backgroundPhoto: Settings['backgroundPhoto']
      if (preferences.chatBackground.preset === 'photo') {
        const photo = object(raw.backgroundPhoto)
        if (photo.id !== preferences.chatBackground.photoId || typeof photo.data !== 'string' || photo.data.length > Math.ceil(maxBackgroundPhotoBytes / 3) * 4) throw new Error(tr('저장된 배경 사진을 읽을 수 없습니다.'))
        const bytes = Buffer.from(photo.data, 'base64')
        try {
          if (bytes.toString('base64') !== photo.data) throw new Error(tr('잘못된 배경 사진입니다.'))
          backgroundImageInfo(bytes, true)
          backgroundPhoto = { id: photo.id as string, data: photo.data }
        } finally { bytes.fill(0) }
      }
      this.value = { version: 1, preferences, window: window as SavedWindow | undefined, backgroundPhoto, ...(raw.trayHintSeen === true ? { trayHintSeen: true as const } : {}),
        ...(raw.trayFlashRemembered === true ? { trayFlashRemembered: true as const } : {}) }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error(tr('설정 파일을 읽을 수 없습니다. 원본 파일은 보존됩니다.'))
      const theme: ChatThemeId = await usedBefore(this.directory) ? 'classic' : 'cloud'
      this.value = { version: 1, preferences: { ...defaultPreferences, chatTheme: theme } }
      decided = { raw: { version: 1 }, theme }
    }
    // Written at once, so it is decided only once. The file is otherwise kept as it was read (a later version's
    // settings stay in it); a write that fails leaves it to be decided again on the next start.
    if (decided) {
      const { raw, theme } = decided
      const preferences = raw.preferences === undefined ? {} : object(raw.preferences)
      await this.commitRaw({ ...raw, preferences: { ...preferences, chatTheme: theme } }).catch(() => {})
    }
  }
  get preferences(): Preferences { return { ...this.value.preferences, chatBackground: { ...this.value.preferences.chatBackground } } }
  get window(): SavedWindow | undefined { return this.value.window ? { ...this.value.window } : undefined }

  photo(id: string): Uint8Array | null {
    return this.value.backgroundPhoto?.id === id && this.value.preferences.chatBackground.preset === 'photo' && this.value.preferences.chatBackground.photoId === id
      ? new Uint8Array(Buffer.from(this.value.backgroundPhoto.data, 'base64')) : null
  }
  update(patch: Partial<Preferences>, photo?: Uint8Array, validate: () => void = () => {}): Promise<void> {
    return this.commit(current => {
      validate()
      let backgroundPhoto = current.backgroundPhoto
      if (patch.chatBackground) {
        if (patch.chatBackground.preset === 'photo') {
          if (photo) {
            backgroundImageInfo(photo, true)
            backgroundPhoto = { id: patch.chatBackground.photoId, data: Buffer.from(photo).toString('base64') }
          } else if (backgroundPhoto?.id !== patch.chatBackground.photoId) throw new Error(tr('사진을 다시 선택해 주세요.'))
        } else backgroundPhoto = undefined
      }
      return { ...current, backgroundPhoto, preferences: { ...current.preferences, ...patch } }
    })
  }
  get trayHintSeen(): boolean { return this.value.trayHintSeen === true }
  get trayFlashRemembered(): boolean { return this.value.trayFlashRemembered === true }
  // The preferences the tray's line changes and whether the flash is kept aside, in one write.
  updateFromTray(patch: Partial<Preferences>, flashRemembered: boolean): Promise<void> {
    return this.commit(current => {
      const { trayFlashRemembered: _, ...rest } = current
      return { ...rest, preferences: { ...current.preferences, ...patch }, ...(flashRemembered ? { trayFlashRemembered: true as const } : {}) }
    })
  }
  markTrayHintSeen(): Promise<void> { return this.commit(current => ({ ...current, trayHintSeen: true })) }
  saveWindow(window: SavedWindow): Promise<void> {
    return this.commit(current => ({ ...current, window }))
  }
  private commitRaw(contents: Record<string, unknown>): Promise<void> {
    const job = this.tail.then(async () => {
      const temporary = `${this.path}.pending`
      const file = await open(temporary, 'w', 0o600)
      try { await file.writeFile(JSON.stringify(contents)); await file.sync() }
      finally { await file.close() }
      await rename(temporary, this.path)
    })
    this.tail = job.catch(() => {})
    return job
  }
  private commit(transform: (current: Settings) => Settings): Promise<void> {
    const job = this.tail.then(async () => {
      const next = transform(this.value)
      const temporary = `${this.path}.pending`
      const file = await open(temporary, 'w', 0o600)
      try { await file.writeFile(JSON.stringify(next)); await file.sync() }
      finally { await file.close() }
      await rename(temporary, this.path)
      this.value = next
    })
    this.tail = job.catch(() => {})
    return job
  }
  async flush(): Promise<void> { await this.tail }
}
