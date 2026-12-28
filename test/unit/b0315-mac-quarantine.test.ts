import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { test } from 'node:test'

// Review 12-04 16:0x ②: tdesktop has macOS mark every file the app writes as downloaded (Telegram/Telegram.plist:67-68 LSFileQuarantineEnabled, 42f8a36d4), so a
// received file saved and then opened goes through Gatekeeper like one from a browser. Left out of 0.241.64 (12-25): the mark falls on the update this app
// downloads too, and Squirrel.Mac's ShipIt takes it off the files inside the new app but not off the app's own folder. macOS then opens the updated app from a
// read-only place of its own (translocation), where it cannot update again; seen without a window with ShipIt itself (reports/desktop/2026-12-25-shipped-only.md).
// tdesktop's updater takes the mark off that folder itself (_other/updater_osx.m RemoveQuarantineFromBundle); since 0.241.65 each received file saved or
// opened is marked by itself instead (src/main/platform/zone-mark.ts, b0105-mac-saved-file-mark.test.ts).
const root = process.cwd()
const build = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).build

test('MQ-1 the app does not ask macOS to mark the files it writes: its own update would carry the mark', () => {
  assert.equal(build.mac.extendInfo.LSFileQuarantineEnabled, undefined)
})

test('MQ-2 nor does the released app', () => {
  const release = createRequire(join(root, 'package.json'))('./electron-builder.release.cjs')
  assert.equal(release.mac.extendInfo.LSFileQuarantineEnabled, undefined)
})

test('MQ-3 the usage descriptions stay as they were', () => {
  for (const key of ['NSMicrophoneUsageDescription', 'NSCameraUsageDescription', 'NSSpeechRecognitionUsageDescription'])
    assert.equal(typeof build.mac.extendInfo[key], 'string', key)
})
