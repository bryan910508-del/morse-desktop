import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// The user's decision (review 12-05 15:0x, «권장대로»): Desktop's own form is right — «계정 추가» stands after the accounts
// always, in the main menu and in Settings, and at the device's limit pressing it opens the limit box (tdesktop's account
// list and its AccountsLimitBox, as TI). This keeps that form, and keeps the box free of any premium or new promise.
// (A tried change to hide the row at the limit, 24ccfd2d on claude/desktop-0315-account-add-row, stays out.)
const list = readFileSync('src/renderer/src/window/accounts-list.tsx', 'utf8')

test('AA-1 «계정 추가» always follows the accounts; at the limit it opens the limit box, below it the first sign-in way', () => {
  assert.match(list, /\n    <button type="button" className="accounts-row add" onClick=\{add\}>/, 'the row has no condition')
  assert.match(list, /if \(states\.length >= max\) \{ onDone\?\.\(\); showAccountsLimit\(max\); return \}/)
  assert.match(list, /void run\(\(\) => window\.morse\.authentication\.addAccount\(\), /)
  assert.match(readFileSync('src/renderer/src/window/main-menu.tsx', 'utf8'), /<AccountsList variant="menu"/)
  assert.match(readFileSync('src/renderer/src/settings/settings-box.tsx', 'utf8'), /<AccountsList variant="settings"/)
})

test('AA-2 the limit box promises nothing: no premium, no more accounts to buy, in any language', () => {
  const box = list.slice(list.indexOf('function AccountsLimitBox'), list.indexOf('export function showAccountsLimit'))
  assert.match(box, /title=\{tr\('계정 한도에 도달했어요'\)\}/)
  assert.match(box, /\{accountLimitText\(max\)\}/)
  assert.doesNotMatch(box, /premium|프리미엄|업그레이드|Morse\+/i)
  const keys = ['계정 한도에 도달했어요', '한 기기에 계정은 두 개까지예요. 더 넣으려면 저장된 계정 하나를 먼저 로그아웃해 주세요.', '한 기기에 계정은 {0}개까지예요. 더 넣으려면 저장된 계정 하나를 먼저 로그아웃해 주세요.']
  for (const file of ['en', 'ru', 'ja']) {
    const table = JSON.parse(readFileSync(`src/shared/i18n/${file}.json`, 'utf8')) as Record<string, string>
    for (const key of keys) {
      const value = table[key]
      if (value === undefined) continue
      assert.doesNotMatch(value, /premium|Morse\+|プレミアム|премиум|upgrade|アップグレード/i, `${file}: ${key}`)
    }
    assert.ok(table[keys[0]!] && table[keys[1]!], `${file}: the box's words`)
  }
})
