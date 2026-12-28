import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as validation from '../../src/shared/validation'
import * as fileTypes from '../../src/main/media/file-types'
import { defaultPreferences } from '../../src/shared/model'

// #174 D24 (review 12-04 17:5x ②): tdesktop's file open confirmations — the warning before a received file opens offers
// «Remember for this file type» (an address-revealing one: «Don't ask me again»), and a checked confirm adds the extension
// to noWarningExtensions or turns ipRevealWarning off (data/data_document_resolver.cpp:78-143); LauncherWouldWarn then
// asks only about what is not on the list (:185-198). Settings › Privacy and Security › File open confirmations edits the
// list — space-separated, ≤ 10240 letters, ≤ 1024 kinds — and the address warning (settings_privacy_security.cpp:1140-1160,
// OpenFileConfirmationsBox). Defaults: an empty list, the address warning on.
const v = validation as unknown as Record<string, unknown>
const f = fileTypes as unknown as Record<string, unknown>
const prefs = defaultPreferences as unknown as Record<string, unknown>
type Warn = (warning: string, extension: string, preferences: { noWarningExtensions?: readonly string[]; ipRevealWarning?: boolean }) => boolean

test('FC-1 nothing trusted by default, the address warning on; kept as checked lists', () => {
  assert.deepEqual(prefs.noWarningExtensions, [])
  assert.equal(prefs.ipRevealWarning, true)
  assert.deepEqual(validation.preferencePatch({ noWarningExtensions: ['exe', 'js'] }), { noWarningExtensions: ['exe', 'js'] })
  assert.deepEqual(validation.preferencePatch({ ipRevealWarning: false }), { ipRevealWarning: false })
  for (const bad of ['exe', ['a/b'], ['..'], [''], [7], Array.from({ length: 1025 }, (_, i) => `x${i}`)])
    assert.throws(() => validation.preferencePatch({ noWarningExtensions: bad }), JSON.stringify(bad).slice(0, 40))
})

test('FC-2 the box\'s words become the list: split on spaces, lower case, no dot, each once, within the bounds', () => {
  const list = v.extensionList as ((text: string) => string[]) | undefined
  assert.equal(typeof list, 'function')
  assert.deepEqual(list!('  .EXE js\npy  js PY '), ['exe', 'js', 'py'])
  assert.deepEqual(list!('a/b .. ok'), ['ok'], 'what is not a kind is left out')
  assert.equal(list!(Array.from({ length: 2000 }, (_, i) => `k${i}`).join(' ')).length, 1024)
  assert.ok(list!('z'.repeat(20000)).length === 0, 'the text is cut at 10240 letters first')
})

test('FC-3 asked only about what is not trusted', () => {
  const warns = f.launcherWouldWarn as Warn | undefined
  assert.equal(typeof warns, 'function')
  const trusted = { noWarningExtensions: ['exe'], ipRevealWarning: true }
  assert.equal(warns!('program', 'exe', trusted), false)
  assert.equal(warns!('unknown', 'exe', trusted), false)
  assert.equal(warns!('program', 'bat', trusted), true)
  assert.equal(warns!('address', 'html', trusted), true)
  assert.equal(warns!('address', 'html', { noWarningExtensions: ['html'], ipRevealWarning: true }), true, 'the address warning is its own switch')
  assert.equal(warns!('address', 'html', { noWarningExtensions: [], ipRevealWarning: false }), false)
  assert.equal(warns!('program', 'exe', {}), true, 'a setting never stored warns')
})

test('FC-4 the warning offers to remember, and a checked «열기» keeps it', () => {
  const main = readFileSync('src/main/index.ts', 'utf8')
  assert.match(main, /if \(!launcherWouldWarn\(warning, extension, settings\.preferences\)\) return true/)
  assert.match(main, /checkboxLabel: warning === 'address' \? tr\('다시 묻지 않기'\) : tr\('이 파일 종류는 다시 묻지 않기'\)/)
  assert.match(main, /if \(result\.response === 0 && result\.checkboxChecked\) void changePreferences\(warning === 'address' \? \{ ipRevealWarning: false \}/)
})

test('FC-5 Settings › 개인 계정 및 보안 › 파일 열기 확인', () => {
  assert.ok(existsSync('src/renderer/src/settings/file-confirmations-box.tsx'))
  const box = readFileSync('src/renderer/src/settings/file-confirmations-box.tsx', 'utf8')
  assert.match(box, /extensionList\(/)
  assert.match(box, /update\(\{ noWarningExtensions: [a-z]+, ipRevealWarning: [a-z]+ \}\)/)
  const page = readFileSync('src/renderer/src/settings/settings-box.tsx', 'utf8')
  assert.match(page, /label=\{tr\('파일 열기 확인'\)\}[^\n]*onClick=\{\(\) => showFileConfirmationsBox\(\)\}/)
  for (const file of ['src/shared/i18n/en.json', 'src/shared/i18n/ru.json']) {
    const words = JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>
    for (const text of ['파일 열기 확인', '다시 묻지 않기', '이 파일 종류는 다시 묻지 않기', '확인 없이 열 파일 종류', 'IP 주소가 드러날 수 있는 파일은 묻기'])
      assert.ok(words[text], `${file}: ${text}`)
  }
})
