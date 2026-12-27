import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SettingsStore } from '../../src/main/platform/settings'
import { defaultPreferences } from '../../src/shared/model'
import { autoDownloadPhotoBytes, autoDownloadVideoBytes } from '../../src/shared/auto-download'

// A settings file written by another version of the app: what it no longer knows is left behind, so the app still
// opens. #656: a value it does not know is that setting's default. #716: a file of another form opens with the first settings,
// and stays beside.
async function store(contents: string): Promise<{ store: SettingsStore; path: string }> {
  const directory = await mkdtemp(join(tmpdir(), 'morse-settings-'))
  const path = join(directory, 'preferences.json')
  await writeFile(path, contents)
  return { store: new SettingsStore(directory), path }
}

test('a setting this version does not know is left behind', async () => {
  const { store: settings, path } = await store(JSON.stringify({ version: 1, preferences: { theme: 'dark', autoDeleteOnlyMyMessages: false, messageFontSize: 17 } }))
  await settings.load()
  assert.equal(settings.preferences.theme, 'dark')
  assert.equal(settings.preferences.messageFontSize, 17, 'the settings beside it are kept')
  assert.equal('autoDeleteOnlyMyMessages' in settings.preferences, false)
  // Chat themes (b0107-chat-themes CT-2): the one write on reading is the theme decided once, and it keeps the file as read.
  assert.ok((await readFile(path, 'utf8')).includes('autoDeleteOnlyMyMessages'), 'what reading the file writes keeps it')
})

test('#656 a value this version does not know is the default, the settings beside it stay; an empty file falls back', async () => {
  const bad = await store(JSON.stringify({ version: 1, preferences: { theme: 'aquamarine', language: 'xx', messageFontSize: 17, autoDownloadPhotos: { user: 3 }, chatTheme: 'next' } }))
  await bad.store.load()
  assert.deepEqual(bad.store.preferences, { ...defaultPreferences, messageFontSize: 17 })
  const missing = await store(JSON.stringify({ version: 1 }))
  await missing.store.load()
  assert.deepEqual(missing.store.preferences, { ...defaultPreferences, chatTheme: 'classic' }, 'a file from before: «클래식» (b0107-chat-themes CT-2)')
  const old = await store(JSON.stringify({ version: 2, preferences: {} }))
  await old.store.load()
  assert.deepEqual(old.store.preferences, { ...defaultPreferences, chatTheme: 'classic' })
  assert.equal(await readFile(join(old.path, '..', 'preferences-unreadable.json'), 'utf8'), JSON.stringify({ version: 2, preferences: {} }))
})

// The user, 12-24 («앱 사진 내려받기 자동 내려받기로 설정해라»): photos up to 16 MB from every room, chosen in 0.241.62 or 0.241.63, still come by themselves after
// the update. The new settings have no size for a photo, so whatever it is held to here nobody could put back.
test('photos set to 16 MB in 0.241.62 or 0.241.63 come as before after the update, kept over a restart; one held back stays held back', async () => {
  const mb = 1024 * 1024, all = (value: number): Record<string, number> => ({ user: value, group: value, channel: value })
  const opened = async (preferences: Record<string, unknown>): Promise<number[][]> => {
    const { store: settings, path } = await store(JSON.stringify({ version: 1, preferences: { chatTheme: 'classic', ...preferences } })), read = (s: SettingsStore): number[][] =>
      [autoDownloadPhotoBytes, autoDownloadVideoBytes].map(bytes => (['user', 'group', 'channel'] as const).map(source => bytes(s.preferences.autoDownload, source)))
    await settings.load(); const first = read(settings); await settings.update({ messageFontSize: 18 }); const again = new SettingsStore(join(path, '..')); await again.load(); assert.deepEqual(read(again), first); return first
  }
  assert.deepEqual((await opened({ autoDownloadPhotos: all(16 * mb) }))[0], [16 * mb, 16 * mb, 16 * mb], '0.241.62: photos alone')
  assert.deepEqual(await opened({ autoDownloadPhotos: all(16 * mb), autoDownloadVideos: all(20 * mb) }), [[16 * mb, 16 * mb, 16 * mb], [20 * mb, 20 * mb, 20 * mb]], '0.241.63: videos beside them')
  assert.deepEqual((await opened({ autoDownloadPhotos: { user: 16 * mb, group: 0, channel: 16 * mb } }))[0], [16 * mb, 0, 16 * mb]); assert.deepEqual((await opened({ autoDownloadPhotos: all(0) }))[0], [0, 0, 0])
})

test('#656 日本語 is kept where 0.241.61 does not look, so that version still opens after it', async () => {
  const { store: settings, path } = await store(JSON.stringify({ version: 1, preferences: { language: 'ru', chatTheme: 'classic' } }))
  await settings.load(); await settings.update({ language: 'ja' }); assert.equal(settings.preferences.language, 'ja')
  const written = async (): Promise<Record<string, unknown>> => (JSON.parse(await readFile(path, 'utf8')) as { preferences: Record<string, unknown> }).preferences
  assert.equal((await written()).language, null, '0.241.61 takes null, ko, en and ru (validation.ts:59) and leaves unknown keys out')
  const again = new SettingsStore(join(path, '..')); await again.load(); assert.equal(again.preferences.language, 'ja')
  await again.update({ messageFontSize: 18 }); assert.equal((await written()).language, null); assert.equal(again.preferences.language, 'ja')
  await again.update({ language: 'ko' }); assert.equal((await written()).language, 'ko'); assert.equal('languageChoice' in await written(), false)
  // 日本語 chosen in a 0.241.63 made before this is still read.
  const early = await store(JSON.stringify({ version: 1, preferences: { language: 'ja', chatTheme: 'classic' } })); await early.store.load(); assert.equal(early.store.preferences.language, 'ja')
  assert.match(await readFile('src/main/boot.ts', 'utf8'), /return storedLanguage\(/, 'the start-up entry reads the same choice')
})
