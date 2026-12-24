import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { defaultPreferences } from '../../src/shared/model'
import { preferencePatch } from '../../src/shared/validation'
import en from '../../src/shared/i18n/en.json'
import ru from '../../src/shared/i18n/ru.json'

// P2 gaps 3 #5 (review 11-27 21:4x 3): with more than one account signed in, the person chooses whether every account
// notifies or only the one in use, as tdesktop's «Show notifications from — All accounts»
// (settings/sections/settings_notifications.cpp:899-940 BuildMultiAccountSection; turned off, the other accounts'
// notices are cleared :921-931). Off, another account's notices are skipped (window/notifications_manager.cpp:356-358).

test('on by default, kept as a boolean preference', () => {
  assert.equal(defaultPreferences.notifyAllAccounts, true)
  assert.deepEqual(preferencePatch({ notifyAllAccounts: false }), { notifyAllAccounts: false })
  assert.throws(() => preferencePatch({ notifyAllAccounts: 'no' }))
})

test('main: off, an account not in use shows and alerts nothing; turning it off clears the others\' notices', () => {
  const main = readFileSync('src/main/index.ts', 'utf8')
  assert.match(main, /const notifiesNow = \(\): boolean => settings\.preferences\.notifyAllAccounts \|\| accounts\.active\?\.profile\.uid === uid/)
  assert.match(main, /show: \(content, click, dismiss, actions\) => notifiesNow\(\) \? notifications\.show\(uid, \{ \.\.\.content, title: withTargetAccount\([^\n]*\) \}, click, dismiss, actions\) : null/)
  assert.match(main, /alert: \(\) => \{ if \(notifiesNow\(\)\) desktopShell\.alert\(\) \}/)
  assert.match(main, /if \('notifyAllAccounts' in update && !settings\.preferences\.notifyAllAccounts\) for \(const session of accounts\.all\) if \(session !== accounts\.active\) session\.notificationPreferencesChanged\(\)/)
})

test('settings: the switch shows only with more than one account', () => {
  const box = readFileSync('src/renderer/src/settings/settings-box.tsx', 'utf8')
  assert.match(box, /\{otherAccounts && <>\s*<div className="section-label">\{tr\('알림 받을 계정'\)\}<\/div>\s*<Toggle label=\{tr\('모든 계정'\)\} detail=\{tr\('끄면 지금 쓰고 있는 계정의 알림만 받습니다'\)\} checked=\{preferences\.notifyAllAccounts\}/)
  for (const key of ['알림 받을 계정', '모든 계정', '끄면 지금 쓰고 있는 계정의 알림만 받습니다']) {
    assert.ok(key in en, key); assert.ok(key in ru, key)
  }
})
