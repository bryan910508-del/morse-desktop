import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { defaultPreferences } from '../../src/shared/model'
import { preferencePatch } from '../../src/shared/validation'

// Review 12-02 19:0x (settings gaps D13, #174 P3 묶음): tdesktop's «Suggest emoji» (settings/sections/settings_chat.cpp:
// 1480-1490, Core::Settings suggestEmoji) turns the emoji strip over the field off; Desktop's strip (#90) had no switch.
// On by default, as there.
test('S-1 a switch, on by default', () => {
  assert.equal((defaultPreferences as unknown as { suggestEmoji?: boolean }).suggestEmoji, true)
  assert.equal((preferencePatch({ suggestEmoji: false }) as { suggestEmoji?: boolean }).suggestEmoji, false)
  assert.throws(() => preferencePatch({ suggestEmoji: 'no' }))
})

test('S-2 the strip asks only while it is on; Settings › 채팅 설정 holds it before the sticker one', () => {
  const compose = readFileSync('src/renderer/src/history/compose.tsx', 'utf8')
  assert.match(compose, /const suggestEmoji = useDesktop\(snapshot => snapshot\?\.preferences\.suggestEmoji \?\? true\)/)
  assert.match(compose, /useEmojiSuggest\(value, caret, loaded && focused && suggestEmoji,/)
  const settings = readFileSync('src/renderer/src/settings/settings-box.tsx', 'utf8')
  const emoji = settings.indexOf("<Toggle label={tr('이모지 제안')}"), stickers = settings.indexOf("<Toggle label={tr('이모지로 스티커 제안')}")
  assert.ok(emoji > 0 && emoji < stickers, 'before «이모지로 스티커 추천», as tdesktop orders them (:1483 · :1517)')
  for (const lang of ['en', 'ru']) {
    const words = JSON.parse(readFileSync(`src/shared/i18n/${lang}.json`, 'utf8')) as Record<string, string>
    assert.ok(words['이모지 제안'], lang)
  }
})
