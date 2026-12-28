import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { defaultPreferences } from '../../src/shared/model'
import { preferencePatch } from '../../src/shared/validation'

// Review 12-02 19:0x (settings gaps D13, #174 P3): tdesktop's «Loop animated stickers» (settings/sections/settings_chat.cpp:
// 1525-1531, Core::Settings loopAnimatedStickers) — off, a sticker in the chat plays once (history/view/media/
// history_view_sticker.cpp:370-375 playOnce); the panel and a pack's sheet go on as before. On by default.
test('L-1 a switch, on by default', () => {
  assert.equal((defaultPreferences as unknown as { loopAnimatedStickers?: boolean }).loopAnimatedStickers, true)
  assert.equal((preferencePatch({ loopAnimatedStickers: false }) as { loopAnimatedStickers?: boolean }).loopAnimatedStickers, false)
  assert.throws(() => preferencePatch({ loopAnimatedStickers: 1 }))
})

test('L-2 the chat\'s sticker plays once while it is off; the view loops only what moves and only when asked', () => {
  const view = readFileSync('src/renderer/src/history/sticker-video.tsx', 'utf8')
  // Bundle 0315 (D26 beside it): the same video takes still too — loop is still its own prop.
  assert.match(view, /export function StickerVideo\(\{ src, loop = true, still = false, lazy = false, onReady \}: \{ src: string; loop\?: boolean; still\?: boolean; lazy\?: boolean; onReady\?: \(\) => void \}\)/)
  assert.match(view, /video\.loop = moves && loop\n/)
  const message = readFileSync('src/renderer/src/history/message.tsx', 'utf8')
  assert.match(message, /const loopStickers = useDesktop\(snapshot => snapshot\?\.preferences\.loopAnimatedStickers \?\? true\)/)
  assert.equal((message.match(/<StickerVideo src=\{ready\.url\} loop=\{loopStickers\} still=\{stillStickers\} \/>/g) ?? []).length, 2, 'both of the bubble\'s')
  const settings = readFileSync('src/renderer/src/settings/settings-box.tsx', 'utf8')
  assert.match(settings, /<Toggle label=\{tr\('스티커 반복 재생'\)\}/)
  for (const lang of ['en', 'ru']) {
    const words = JSON.parse(readFileSync(`src/shared/i18n/${lang}.json`, 'utf8')) as Record<string, string>
    assert.ok(words['스티커 반복 재생'], lang)
  }
})
