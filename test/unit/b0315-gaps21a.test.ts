import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// P2 gaps-21 ★1 (reports/desktop/2026-12-06-p2-gaps-21.md) @42f8a36d4: a word underlined as misspelled offered only its suggestions,
// so a name or a word one uses stayed underlined every time. tdesktop's menu adds it to the dictionary (lng_spellchecker_add
// «Add to Dictionary», chat_helpers/spellchecker_common.cpp:550-553). Electron has the same (Session.addWordToSpellCheckerDictionary);
// it has nothing for tdesktop's «Ignore», which is left out.
test('G21A-1 a misspelled word\'s menu adds it to the dictionary', () => {
  const main = readFileSync('src/main/index.ts', 'utf8')
  assert.match(main, /\{ label: tr\('사전에 추가'\), choose: \(\) => \{ window\.webContents\.session\.addWordToSpellCheckerDictionary\(params\.misspelledWord\); return null \} \}/)
  for (const locale of ['en', 'ru', 'ja']) assert.ok(JSON.parse(readFileSync(`src/shared/i18n/${locale}.json`, 'utf8'))['사전에 추가'], locale)
})
