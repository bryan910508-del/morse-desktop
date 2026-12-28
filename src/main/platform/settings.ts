import { copyFile, mkdir, open, readFile, rename, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { Rectangle } from 'electron'
import { defaultPreferences, type Preferences } from '../../shared/model'
import { cacheSizeSteps } from '../../shared/cache-limits'
import { object, preferencePatch } from '../../shared/validation'
import { backgroundImageInfo, maxBackgroundPhotoBytes } from '../../shared/background-photo-bytes'
import { tr } from '../../shared/i18n'
import { languageToStore, storedLanguage } from '../../shared/i18n/resolve'
import { migrateCloseToTray } from '../../shared/close-to-tray'
import type { ChatThemeId } from '../../shared/chat-themes'
import { migrateAutoDownload } from '../../shared/auto-download'

export interface SavedWindow extends Rectangle { maximized?: boolean }
// trayHintSeen: B374, the Windows balloon «still running here» was shown once (tdesktop cSeenTrayTooltip).
// trayFlashRemembered: B378, the tray's «off» turned the flash off with the notifications and gives it back with them
// (tdesktop rememberedFlashBounceNotifyFromTray, tray.cpp:156-200).
interface Settings { version: 1; preferences: Preferences; window?: SavedWindow; backgroundPhoto?: { id: string; data: string }; trayHintSeen?: true; trayFlashRemembered?: true }

// #1091 (the user 12-27 14:03 «응 권장대로» · 14:16 «권장대로해라»): a new install shows a notification's name and words from the start, and its icon's
// number leaves muted chats out, as on the phones. defaultPreferences keeps what was there before, so a computer in use stays as it is — also one
// whose file does not name them, or cannot be read.
const firstInstall = { showNotificationName: true, showNotificationPreview: true, badgeIncludeMuted: false } as const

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

// A place that is not one is no place: the window opens where a first one does.
function savedWindow(raw: unknown): SavedWindow | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const { x, y, width, height, maximized } = raw as Record<string, unknown>
  if (![x, y, width, height].every(value => typeof value === 'number' && Number.isFinite(value))) return undefined
  return { x, y, width, height, ...(maximized === true ? { maximized } : {}) } as SavedWindow
}

// Review 12-27 21:07 ㉠: while the file cannot be read, what it says of the person's privacy is not known, so it is taken as they may have set it — no
// words or name in a notification, no trace of a story seen, no «typing» — and the cache takes nothing away. The rest is as on a first start.
const whileUnread: Partial<Preferences> = { chatTheme: 'classic', showNotificationPreview: false, showNotificationName: false, storyStealth: true, sendTypingIndicator: false,
  cacheLimits: { bytes: Math.max(...cacheSizeSteps), days: 0 } }
// Read again by itself: 3 s, then twice as long each time, to five minutes.
const readAgainMs = (attempt: number): number => Math.min(300000, 3000 * 2 ** attempt)

interface Decided { raw: Record<string, unknown>; theme: ChatThemeId; fresh?: true }
const readTries = 8
// One writer serializes preference and geometry changes. No account secrets live here.
export class SettingsStore {
  private value: Settings = { version: 1, preferences: { ...defaultPreferences } }
  private tail: Promise<unknown> = Promise.resolve()
  private readonly path: string
  // The file is there and could not be read — a virus scanner holding it on Windows, a disk that did not answer: nothing is known of it,
  // so nothing is written over it (the hunt of 12-27). It is read again by itself, and before the next change.
  private unread = false
  private readTimer: ReturnType<typeof setTimeout> | undefined
  private cameBack: () => void = () => {}
  constructor(private readonly directory: string, private readonly again: (attempt: number) => number = readAgainMs) { this.path = join(directory, 'preferences.json') }
  // Whether what is shown stands in for a file that is there and not read yet.
  get waiting(): boolean { return this.unread }
  // Told when that file has been read after all: every setting may be another one now.
  onRead(listener: () => void): void { this.cameBack = listener }

  async load(): Promise<void> {
    await mkdir(this.directory, { recursive: true, mode: 0o700 })
    const decided = await this.read(readTries)
    // Written at once, so it is decided only once. The file is otherwise kept as it was read (a later version's
    // settings stay in it); a write that fails leaves it to be decided again on the next start.
    if (decided) {
      const { raw, theme, fresh } = decided
      const preferences = raw.preferences === undefined ? {} : object(raw.preferences)
      await this.commitRaw({ ...raw, preferences: { ...preferences, chatTheme: theme, ...(fresh ? firstInstall : {}) } }).catch(() => {})
    }
    if (this.unread) this.readLater(0)
  }
  private readLater(attempt: number): void {
    clearTimeout(this.readTimer)
    this.readTimer = setTimeout(() => {
      this.tail = this.tail.then(() => this.readAgain()).catch(() => {}).then(() => { if (this.unread) this.readLater(attempt + 1) })
    }, this.again(attempt))
    this.readTimer.unref()
  }
  private async readAgain(): Promise<void> {
    if (!this.unread) return
    await this.read(1)
    if (!this.unread) this.cameBack()
  }
  // The file's words, or null when it is there and cannot be read. None at all is thrown, as before.
  private async contents(tries: number): Promise<string | null> {
    for (let attempt = 1; ; attempt++) {
      try { return await readFile(this.path, 'utf8') }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw error
        if (attempt >= tries) return null
        await new Promise(resolve => setTimeout(resolve, 100))
      }
    }
  }
  private async read(tries: number): Promise<Decided | null> {
    let decided: Decided | null = null
    try {
      const contents = await this.contents(tries)
      this.unread = contents === null
      if (contents === null) { this.value = { version: 1, preferences: { ...defaultPreferences, ...whileUnread } }; return null }
      const raw = object(JSON.parse(contents))
      if (raw.version !== 1) throw new Error('Unsupported settings file')
      // A file written by another version may hold a setting this one no longer has (and the next one may add some):
      // what is not known is left behind, a setting or a value of one (#656: a language, a theme), and that setting is
      // read as its default. Refusing the whole file would keep the app from opening at all.
      const stored = migrateAutoDownload(migrateCloseToTray(raw.preferences === undefined ? {} : object(raw.preferences)))
      const preferences = { ...defaultPreferences }
      for (const [key, value] of Object.entries(stored)) {
        if (key in defaultPreferences) try { Object.assign(preferences, preferencePatch({ [key]: value })) } catch { /* its default */ }
      }
      preferences.language = storedLanguage(stored)
      if (stored.chatTheme === undefined) { preferences.chatTheme = 'classic'; decided = { raw, theme: 'classic' } }
      const window = savedWindow(raw.window)
      let backgroundPhoto: Settings['backgroundPhoto']
      if (preferences.chatBackground.preset === 'photo') try {
        const photo = object(raw.backgroundPhoto)
        if (photo.id !== preferences.chatBackground.photoId || typeof photo.data !== 'string' || photo.data.length > Math.ceil(maxBackgroundPhotoBytes / 3) * 4) throw new Error('Unreadable background photo')
        const bytes = Buffer.from(photo.data, 'base64')
        try {
          if (bytes.toString('base64') !== photo.data) throw new Error('Unreadable background photo')
          backgroundImageInfo(bytes, true)
          backgroundPhoto = { id: photo.id as string, data: photo.data }
        } finally { bytes.fill(0) }
      } catch { preferences.chatBackground = { ...defaultPreferences.chatBackground } }
      this.value = { version: 1, preferences, window, backgroundPhoto, ...(raw.trayHintSeen === true ? { trayHintSeen: true as const } : {}),
        ...(raw.trayFlashRemembered === true ? { trayFlashRemembered: true as const } : {}) }
    } catch (error) {
      // #716: a file that cannot be read at all kept the app from opening at every start. It opens with the first settings,
      // as tdesktop writes its own anew (localstorage.cpp readSettings → writeSettings), and the file stays beside.
      this.unread = false
      const damaged = (error as NodeJS.ErrnoException).code !== 'ENOENT'
      if (damaged) await copyFile(this.path, join(this.directory, 'preferences-unreadable.json')).catch(() => {})
      const fresh = !damaged && !await usedBefore(this.directory), theme: ChatThemeId = fresh ? 'cloud' : 'classic'
      this.value = { version: 1, preferences: { ...defaultPreferences, chatTheme: theme, ...(fresh ? firstInstall : {}) } }
      decided = { raw: { version: 1 }, theme, ...(fresh ? { fresh } : {}) }
    }
    return decided
  }
  // Before a change is written: the file is read once more. Still closed, a change the person makes puts it aside whole, as a damaged one
  // is, so their setting holds; the window's place and the like wait for a file that opens.
  private async settled(asked: boolean): Promise<void> {
    if (!this.unread) return
    await this.readAgain()
    if (!this.unread) return
    if (!asked) throw new Error('Settings file cannot be read now')
    await rename(this.path, join(this.directory, 'preferences-unreadable.json'))
    this.unread = false
    // What stood in while it was waited for was never the person's choice: the first settings are written with their change, and told of.
    this.value = { version: 1, preferences: { ...defaultPreferences, chatTheme: 'classic' } }
    this.cameBack()
  }
  get preferences(): Preferences { return { ...this.value.preferences, chatBackground: { ...this.value.preferences.chatBackground } } }
  get window(): SavedWindow | undefined { return this.value.window ? { ...this.value.window } : undefined }

  photo(id: string): Uint8Array | null {
    return this.value.backgroundPhoto?.id === id && this.value.preferences.chatBackground.preset === 'photo' && this.value.preferences.chatBackground.photoId === id
      ? new Uint8Array(Buffer.from(this.value.backgroundPhoto.data, 'base64')) : null
  }
  update(patch: Partial<Preferences>, photo?: Uint8Array, validate: () => void = () => {}): Promise<void> {
    return this.commit(true, current => {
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
    return this.commit(true, current => {
      const { trayFlashRemembered: _, ...rest } = current
      return { ...rest, preferences: { ...current.preferences, ...patch }, ...(flashRemembered ? { trayFlashRemembered: true as const } : {}) }
    })
  }
  markTrayHintSeen(): Promise<void> { return this.commit(false, current => ({ ...current, trayHintSeen: true })) }
  saveWindow(window: SavedWindow): Promise<void> {
    return this.commit(false, current => ({ ...current, window }))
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
  private commit(asked: boolean, transform: (current: Settings) => Settings): Promise<void> {
    const job = this.tail.then(async () => {
      await this.settled(asked)
      const next = transform(this.value)
      const temporary = `${this.path}.pending`
      const file = await open(temporary, 'w', 0o600)
      try { await file.writeFile(JSON.stringify({ ...next, preferences: { ...next.preferences, ...languageToStore(next.preferences.language) } })); await file.sync() }
      finally { await file.close() }
      await rename(temporary, this.path)
      this.value = next
    })
    this.tail = job.catch(() => {})
    return job
  }
  async flush(): Promise<void> { await this.tail }
}
