import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { autoDownloadAllows, autoDownloadPhotoMostBytes, autoDownloadFromPhotos, migrateAutoDownload, autoDownloadPhotoBytes, autoDownloadSettings, autoDownloadSettingsDefaults,
  autoDownloadSizeLabel, autoDownloadSizeSteps, type AutoDownloadSettings } from '../../src/shared/auto-download'
import { defaultPreferences } from '../../src/shared/model'
import { preferencePatch } from '../../src/shared/validation'

// Review 12-02 16:2x (backlog #163, contracts/auto-download.md — Desktop §11, settled ⓐ ⓑ ⓒ): automatic download by kind
// (photo · video · file) × the rooms it comes from, with a size bar for videos and files. Desktop knows no network, as
// tdesktop keeps none (data/data_auto_download.h:20-38): each kind is on or off and has one bar (ⓐ). Defaults (§3 · §4
// Desktop): photos on, videos on up to 8 MB — fetched ahead into the sealed cache so the viewer opens them at once (ⓑ) —
// files off up to 8 MB, every kind of room (tdesktop SetDefaultsForSource, data_auto_download.cpp:90-104) — but videos not from
// channels, as the user chose on 12-21. The photo
// setting people have (a size per source) becomes the switches it meant: 0 off, anything else on (ⓒ).
const MB = 1024 * 1024
const all = { user: true, group: true, channel: true }
const set = (change: (value: AutoDownloadSettings) => void): AutoDownloadSettings => { const value = structuredClone(autoDownloadSettingsDefaults); change(value); return value }

test('A-1 defaults, and the bar\'s steps (§3 · §4 · §5)', () => {
  assert.deepEqual(autoDownloadSettingsDefaults, { photo: { on: true, sources: all, limit: autoDownloadPhotoMostBytes }, video: { on: true, sources: { user: true, group: true, channel: false }, limit: 8 * MB }, file: { on: false, sources: all, limit: 8 * MB } })
  assert.deepEqual(defaultPreferences.autoDownload, autoDownloadSettingsDefaults)
  assert.deepEqual(autoDownloadSizeSteps, [512 * 1024, MB, 2 * MB, 3 * MB, 5 * MB, 10 * MB, 15 * MB, 20 * MB, 50 * MB, 100 * MB, 200 * MB])
  assert.equal(autoDownloadSizeLabel(512 * 1024), '512 KB')
  assert.equal(autoDownloadSizeLabel(8 * MB), '8 MB')
})

test('A-2 the contract\'s judgment (§7) in Desktop\'s form — on or off, one limit', () => {
  const defaults = autoDownloadSettingsDefaults
  assert.equal(autoDownloadAllows(defaults, 'video', 'group', 9 * MB), false, 'over 8 MB')
  assert.equal(autoDownloadAllows(defaults, 'video', 'group', 7 * MB), true)
  assert.equal(autoDownloadAllows(set(value => { value.video.sources.group = false }), 'video', 'group', 7 * MB), false, 'groups left out')
  assert.equal(autoDownloadAllows(set(value => { value.video.limit = 2 * MB }), 'video', 'user', 3 * MB), false)
  const files = set(value => { value.file.on = true; value.file.limit = 3 * MB })
  assert.equal(autoDownloadAllows(files, 'file', 'user', 3 * MB), true, 'exactly the limit')
  assert.equal(autoDownloadAllows(files, 'file', 'user', 3 * MB + 1), false)
  assert.equal(autoDownloadAllows(defaults, 'file', 'user', 1024), false, 'files are off by default')
  assert.equal(autoDownloadAllows(defaults, 'video', 'user', undefined), false, 'a size not known')
  assert.equal(autoDownloadAllows(defaults, 'video', 'user', 0), false)
  assert.equal(autoDownloadAllows(set(value => { value.photo.sources.channel = false }), 'photo', 'channel'), false, 'an inquiry room with channels left out')
  assert.equal(autoDownloadAllows(set(value => { value.photo.sources = { user: false, group: true, channel: false } }), 'photo', 'group'), true, 'a discussion room is a group')
  assert.equal(autoDownloadAllows(set(value => { value.photo.on = false }), 'photo', 'user'), false)
  assert.equal(autoDownloadPhotoBytes(defaults, 'user'), 16 * MB, 'a photo comes (§7-5): all a preview can keep')
  assert.equal(autoDownloadPhotoBytes(set(value => { value.photo.sources.user = false }), 'user'), 0)
})

test('A-3 the photo setting people have becomes the switches it meant (ⓒ); the new setting wins once written', () => {
  assert.deepEqual(autoDownloadFromPhotos({ user: 0, group: 8 * MB, channel: 16 * MB }).photo, { on: true, sources: { user: false, group: true, channel: true }, limit: autoDownloadPhotoMostBytes })
  assert.deepEqual(autoDownloadFromPhotos({ user: 0, group: 0, channel: 0 }).photo, { on: false, sources: all, limit: autoDownloadPhotoMostBytes })
  assert.deepEqual(autoDownloadFromPhotos(false).photo.on, false)
  assert.deepEqual(autoDownloadFromPhotos(true), autoDownloadSettingsDefaults)
  assert.deepEqual(autoDownloadFromPhotos({ user: MB, group: MB, channel: MB }).video, autoDownloadSettingsDefaults.video, 'videos and files start at their defaults')
  assert.deepEqual(preferencePatch({ autoDownloadPhotos: { user: 0, group: MB, channel: MB } }).autoDownload?.photo.sources, { user: false, group: true, channel: true })
  const written = set(value => { value.file.on = true })
  assert.deepEqual(preferencePatch({ autoDownload: written, autoDownloadPhotos: false }).autoDownload, written)
  assert.equal('autoDownloadPhotos' in preferencePatch({ autoDownloadPhotos: false }), false, 'the old key is not kept')
  // The settings file is filtered to the keys the preferences have (settings.ts load), so the old key is moved before that.
  assert.deepEqual(migrateAutoDownload({ theme: 'dark', autoDownloadPhotos: { user: 0, group: MB, channel: MB } }),
    { theme: 'dark', autoDownload: autoDownloadFromPhotos({ user: 0, group: MB, channel: MB }) })
  assert.deepEqual(migrateAutoDownload({ autoDownloadPhotos: 'broken' }), {}, 'unreadable: the defaults, not a file the app cannot open')
  assert.deepEqual(migrateAutoDownload({ autoDownload: written, autoDownloadPhotos: false }), { autoDownload: written })
  assert.match(readFileSync('src/main/platform/settings.ts', 'utf8'), /const stored = migrateAutoDownload\(migrateCloseToTray\(/)
})

test('A-4 a stored setting is read strictly: a limit off the bar is the kind\'s default, anything else malformed is refused', () => {
  assert.equal(autoDownloadSettings(set(value => { value.video.limit = 7 })).video.limit, 8 * MB)
  assert.equal(autoDownloadSettings(set(value => { value.video.limit = 20 * MB })).video.limit, 20 * MB)
  for (const raw of [null, 'on', { photo: {} }, set(value => { (value.file as { on: unknown }).on = 'yes' })])
    assert.throws(() => autoDownloadSettings(raw), /자동 미디어 다운로드/)
})

test('A-5 the wiring: main decides every kind — photos as before, files as their bubbles ask their state, videos as their tiles show', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /registerAutoDownload\(credentials, \(\) => events\.notifications\.preferences\(\)\.autoDownload\)/)
  assert.match(session, /autoDownloadAllows\(events\.notifications\.preferences\(\)\.autoDownload, 'file', this\.autoDownloadSourceOf\(chatId\), resource\.summary\.size\)/)
  // The 2-18 merge (review 12-23 ②): the tile says it is on screen (video-shown.ts), one engine fetches (videos-ahead.ts).
  assert.match(session, /autoDownloadVideoBytes\(this\.events\.notifications\.preferences\(\)\.autoDownload, this\.autoDownloadSourceOf\(chatId\)\)/)
  assert.match(session, /autoDownloadVideoBytes\(this\.events\.notifications\.preferences\(\)\.autoDownload, 'channel'\)/)
  const files = readFileSync('src/main/media/opened-files.ts', 'utf8')
  // Day security pass 12-02: the automatic start goes in turn and carries the limit (b0301-auto-download-guard).
  assert.match(files, /const limit = this\.declined\.has\(resource\.path!\) \|\| this\.failed\.has\(resource\.path!\) \? null : this\.automatic\(chatId, resource\)/)
  const tile = readFileSync('src/renderer/src/history/message.tsx', 'utf8')
  assert.match(tile, /useVideoShown\(tile, part\.kind === 'video'/)
  assert.doesNotMatch(tile, /preloadVideo/)
  const settings = readFileSync('src/renderer/src/settings/settings-box.tsx', 'utf8')
  assert.match(settings, /<AutoDownloadPage kind=\{page\.slice\('auto-'\.length\) as AutoDownloadKind\} preferences=\{preferences\} \/>/)
  for (const lang of ['en', 'ru']) {
    const words = JSON.parse(readFileSync(`src/shared/i18n/${lang}.json`, 'utf8')) as Record<string, string>
    for (const key of ['자동 미디어 다운로드', '자동으로 받기', '자동으로 받을 대화', '최대 영상 크기', '최대 파일 크기', '최대 {0}']) assert.ok(words[key], `${lang}: ${key}`)
  }
})
