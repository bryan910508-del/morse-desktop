import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { chatBackground, sameBackground } from '../../src/shared/chat-background'

// P2 gaps-20 #4 (reports/desktop/2026-12-06-p2-gaps-20.md) @42f8a36d4: a photo background could be made lighter or darker but not
// blurred — tdesktop's background preview has «Blurred» for a photo (not a pattern) (BackgroundPreviewBox::recreateBlurCheckbox,
// boxes/background_preview_box.cpp:536-552). Morse keeps backgrounds on this device only (chat-background-table · preferences), so
// the choice is the background's own field.
const photo = { preset: 'photo', brightness: 0, photoId: '0a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d', positionX: 50, positionY: 50 }

test('G20E-1 a photo background may be blurred; the choice is part of what it is', () => {
  assert.deepEqual(chatBackground({ ...photo, blur: true }), { ...photo, blur: true })
  assert.deepEqual(chatBackground(photo), photo, 'one kept before stays as it was')
  assert.throws(() => chatBackground({ ...photo, blur: 'yes' }))
  assert.throws(() => chatBackground({ preset: 'theme', brightness: 0, blur: true }), 'a pattern or a colour has none')
  assert.equal(sameBackground(chatBackground(photo), chatBackground({ ...photo, blur: true })), false)
})

test('G20E-2 the box offers «흐리게» for a photo, and the photo is drawn blurred', () => {
  const box = readFileSync('src/renderer/src/boxes/chat-background-box.tsx', 'utf8'), surface = readFileSync('src/renderer/src/history/background.tsx', 'utf8')
  assert.match(box, /\{photo && <label className="background-slider background-blur"><span>\{tr\('흐리게'\)\}<\/span>/)
  assert.match(surface, /className=\{`history-background-photo\$\{value\.blur \? ' blurred' : ''\}`\}/)
  assert.match(readFileSync('src/renderer/src/styles/history.css', 'utf8'), /\.history-background-photo\.blurred \{ filter: blur\(/)
  for (const locale of ['en', 'ru', 'ja']) assert.ok(JSON.parse(readFileSync(`src/shared/i18n/${locale}.json`, 'utf8'))['흐리게'], locale)
})
