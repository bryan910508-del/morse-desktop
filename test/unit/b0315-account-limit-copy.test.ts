import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// #183 (review 12-04 18:2x, reports/marketing/2026-12-04-onboarding-copy-check.md §2 3a · 3b): Premium cannot be bought, so
// the account-limit screens no longer promise «프리미엄에서 계정 4개까지» — the line is hidden, as iOS hides it (back when
// Premium opens) — and say the way that works instead: log out of a saved account first (Android accounts_limit).
const intro = readFileSync('src/renderer/src/auth/intro.tsx', 'utf8')
const list = readFileSync('src/renderer/src/window/accounts-list.tsx', 'utf8')

test('AL-1 no promise of a fourth account on either limit screen', () => {
  for (const [name, source] of [['intro', intro], ['accounts-list', list]] as const)
    assert.doesNotMatch(source, /프리미엄에서 계정 4개까지 사용할 수 있어요/, name)
})

test('AL-2 both say the way that works: log out of one first', () => {
  assert.match(list, /export function accountLimitText\(max: number\): string \{/)
  assert.match(list, /tr\('한 기기에 계정은 두 개까지예요\. 더 넣으려면 저장된 계정 하나를 먼저 로그아웃해 주세요\.'\)/)
  assert.match(list, /<p className="box-text">\{accountLimitText\(max\)\}<\/p>/)
  assert.match(intro, /<p className="intro-description">\{accountLimitText\(maxAccounts\)\}<\/p>/)
})

test('AL-3 the words in en and ru (marketing §2 3b)', () => {
  const en = JSON.parse(readFileSync('src/shared/i18n/en.json', 'utf8')) as Record<string, string>
  const ru = JSON.parse(readFileSync('src/shared/i18n/ru.json', 'utf8')) as Record<string, string>
  assert.equal(en['한 기기에 계정은 두 개까지예요. 더 넣으려면 저장된 계정 하나를 먼저 로그아웃해 주세요.'], 'You can keep up to two accounts on one device. To add another, log out of one first.')
  assert.equal(ru['한 기기에 계정은 두 개까지예요. 더 넣으려면 저장된 계정 하나를 먼저 로그아웃해 주세요.'], 'На одном устройстве — до двух аккаунтов. Чтобы добавить ещё один, сначала выйдите из одного.')
  for (const words of [en, ru]) assert.ok(words['한 기기에 계정은 {0}개까지예요. 더 넣으려면 저장된 계정 하나를 먼저 로그아웃해 주세요.'])
})
