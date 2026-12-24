import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'

// P2 gaps-27 ★ — Settings › Language (afternoon queue §Desktop, review 12-07 14:4x «gaps-27»; tdesktop 42f8a36d4, cited only):
// LB-1 the restart question is asked in the language now and again in the one chosen (T/lang/lang_cloud_manager.cpp:502-504
//      lng_sure_save_language + "\n\n" + the new language's text).
// LB-2 each row: the language's own name, and under it its English name (T/boxes/language_box.cpp:332-339 nativeName · name).
// LB-3 ↑↓ · PageUp/PageDown · Home/End move along the list (T/boxes/language_box.cpp:224-232 · :383-386).

test('LB-1 the restart question in the language now, then in the one chosen', async () => {
  const i18n = await import('../../src/shared/i18n') as { setLanguage(l: string): void; inBoth?(key: string, other: string): string }
  assert.equal(typeof i18n.inBoth, 'function')
  i18n.setLanguage('ko')
  const key = '언어를 바꾸려면 Morse를 다시 시작해야 해요. 작성 중인 내용은 저장돼요.'
  const en = JSON.parse(readFileSync('src/shared/i18n/en.json', 'utf8'))[key]
  assert.equal(i18n.inBoth!(key, 'en'), `${key}\n\n${en}`)
  assert.equal(i18n.inBoth!(key, 'ko'), key, 'the same language once')
  assert.match(readFileSync('src/renderer/src/settings/settings-box.tsx', 'utf8'), /text: inBoth\('언어를 바꾸려면 Morse를 다시 시작해야 해요\. 작성 중인 내용은 저장돼요\.', next\)/)
})

test('LB-2 under each language\'s own name, its English name', async () => {
  const i18n = await import('../../src/shared/i18n') as { languages: readonly string[]; languageEnglishNames?: Record<string, string> }
  assert.ok(i18n.languageEnglishNames)
  for (const id of i18n.languages) assert.match(i18n.languageEnglishNames![id]!, /^[A-Z][a-z]+$/)
  assert.equal(i18n.languageEnglishNames!.ko, 'Korean')
  assert.match(readFileSync('src/renderer/src/settings/settings-box.tsx', 'utf8'), /<strong>\{languageNames\[id\]\}<\/strong><small>\{languageEnglishNames\[id\]\}<\/small>/)
})

test('LB-3 the list moves with ↑↓ · PageUp/PageDown · Home/End', () => {
  const box = readFileSync('src/renderer/src/settings/settings-box.tsx', 'utf8')
  assert.match(box, /<div className="settings-language-list" role="listbox" aria-label=\{tr\('언어'\)\} onKeyDown=\{move\}>/)
  assert.match(box, /const next = listKeyTarget\(event\.key, index, languages\.length, languages\.length\)/)
})
