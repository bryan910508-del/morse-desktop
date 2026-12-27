import assert from 'node:assert/strict'
import { test } from 'node:test'
import { autoDownloadDefaultBytes, autoDownloadPhotoMostBytes, autoDownloadFromPhotos, autoDownloadPhotoBytes, autoDownloadSettingsDefaults, autoDownloadSource } from '../../src/shared/auto-download'
import { defaultPreferences } from '../../src/shared/model'
import { preferencePatch } from '../../src/shared/validation'
import type { DialogSummary } from '../../src/shared/model'

// Data::AutoDownload: automatic media download is kept for each kind of peer a message can come from. kDefaultMaxSize
// (8 MiB) is what SetDefaultsForSource gives a photo, and zero is off (SetDisabledForSource). Since #163 (review 12-02
// 16:2x, contracts/auto-download.md) a photo is on or off for each kind of room (b0301-auto-download.test.ts has the rest).
const room = (kind: DialogSummary['kind']): DialogSummary => ({ kind }) as DialogSummary

test('a photo comes from a person, a group or a channel, as SourceFromPeer decides', () => {
  assert.equal(autoDownloadSource(room('direct')), 'user')
  assert.equal(autoDownloadSource(room('secret')), 'user')
  // A channel's discussion room is a megagroup, so it is a group like any other.
  assert.equal(autoDownloadSource(room('group')), 'group')
  // A room this account has no dialog for is a channel's own 1:1 inquiry.
  assert.equal(autoDownloadSource(null, true), 'channel')
})

test('Telegram’s default is 8 MiB, a photo comes up to all a preview can keep, and a source left out is zero', () => {
  assert.equal(autoDownloadDefaultBytes, 8 * 1024 * 1024)
  assert.deepEqual(defaultPreferences.autoDownload, autoDownloadSettingsDefaults)
  assert.equal(autoDownloadPhotoBytes(defaultPreferences.autoDownload, 'group'), autoDownloadPhotoMostBytes)
  assert.equal(autoDownloadPhotoBytes({ ...autoDownloadSettingsDefaults, photo: { ...autoDownloadSettingsDefaults.photo, on: false } }, 'user'), 0)
})

// The switch, and then the sizes, are still in the settings people already have on disk.
test('the setting people already had becomes the switches it meant', () => {
  assert.equal(autoDownloadFromPhotos(true).photo.on, true)
  assert.equal(autoDownloadFromPhotos(false).photo.on, false)
  // The user's 12-21 rule: nobody who said «받지 않음» for photos begins to get videos.
  assert.equal(autoDownloadFromPhotos(false).video.on, false)
  assert.deepEqual(autoDownloadFromPhotos(undefined), autoDownloadSettingsDefaults)
  assert.equal(preferencePatch({ autoDownloadPhotos: false }).autoDownload?.photo.on, false)
  const chosen = { user: 0, group: 1024 * 1024, channel: autoDownloadDefaultBytes }
  assert.deepEqual(preferencePatch({ autoDownloadPhotos: chosen }).autoDownload?.photo.sources, { user: false, group: true, channel: true })
})

test('a malformed old setting is refused instead of stored', () => {
  for (const value of [{ user: 0, group: 0 }, { user: -1, group: 0, channel: 0 }, 'off', 12, null])
    assert.throws(() => autoDownloadFromPhotos(value), /자동 미디어 다운로드/)
})
