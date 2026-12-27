import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { defaultPreferences } from '../../src/shared/model'
import { preferencePatch } from '../../src/shared/validation'

// #174 D15 (review 12-04 18:0x, user «권장대로해라»): tdesktop's «Show Translate Button» at the top of the language box
// (boxes/language_box.cpp:1557-1575 LanguageBox::setupTop; lang lng_translate_settings_show · _subtitle · _about) — off,
// the message menu leaves out «Translate» (Ui::SkipTranslate, boxes/translate_box.cpp:496-498).
// Different from Telegram, approved: Morse keeps it ON by default (tdesktop core/core_settings.h:1186 is off) — automatic
// translation is Morse's main feature (user approval 12-04 via review 18:0x). A translation already on screen keeps
// «원문 보기», so turning the button off never traps a translated message.
const prefs = defaultPreferences as unknown as Record<string, unknown>

test('TB-1 shown by default (approved difference), kept as a boolean', () => {
  assert.equal(prefs.translateButton, true)
  assert.deepEqual(preferencePatch({ translateButton: false }), { translateButton: false })
  assert.throws(() => preferencePatch({ translateButton: 'off' }))
})

test('TB-2 the menu offers «번역» only while it is on; «원문 보기» stays', () => {
  const source = readFileSync('src/renderer/src/app/translations.ts', 'utf8')
  assert.match(source, /if \(!shown && \(!translateButtonShown\(\) \|\| !translationOffered\(accountUid, room, message, route\)\)\) return null/)
  assert.match(source, /export function translateButtonShown\(\): boolean \{ return desktop\.value\?\.preferences\?\.translateButton !== false \}/)
})

test('TB-3 Settings › 언어: «메시지 번역» · «번역 단추 보이기» at the top, as tdesktop', () => {
  const page = readFileSync('src/renderer/src/settings/settings-box.tsx', 'utf8')
  const toggle = page.indexOf("<Toggle label={tr('번역 단추 보이기')}")
  assert.ok(toggle > 0, 'the row')
  assert.ok(toggle < page.indexOf('{languages.map(id =>'), 'above the languages')
  assert.match(page, /<Toggle label=\{tr\('번역 단추 보이기'\)\} detail=\{tr\('텍스트가 있는 메시지의 메뉴에 «번역»이 나와요\.'\)\} checked=\{preferences\?\.translateButton !== false\}/)
  for (const file of ['src/shared/i18n/en.json', 'src/shared/i18n/ru.json']) {
    const words = JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>
    for (const text of ['메시지 번역', '번역 단추 보이기', '텍스트가 있는 메시지의 메뉴에 «번역»이 나와요.']) assert.ok(words[text], `${file}: ${text}`)
  }
})
