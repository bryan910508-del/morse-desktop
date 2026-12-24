import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { privacyExceptionMax, privacyRule, samePrivacyRule, withPrivacyExceptions, type PrivacyRule } from '../../src/shared/account-tools'
import en from '../../src/shared/i18n/en.json'
import ru from '../../src/shared/i18n/ru.json'

// P2 gaps 3 #7 (review 11-27 23:1x 4): the last seen and forwarded-message rules edit their exceptions, as iOS's
// PrivacyLastSeenSettingsView does (8dffa83c :63-76 «예외» — «항상 공유» · «절대 공유하지 않음», forwards «항상 허용» ·
// «절대 허용 안 함»; the picker lists the contacts and keeps a chosen person who is not one, :199-285) and tdesktop's
// EditPrivacyBox (boxes/edit_privacy_box.cpp:905-907 the two rows; :668-680 a person put on one list leaves the other).

const rule = (extra: Partial<PrivacyRule> = {}): PrivacyRule => ({ mode: 'contacts', alwaysShareWith: ['a', 'b'], neverShareWith: ['c', 'd'], ...extra })

test('a list set replaces that list and takes its people off the other one', () => {
  assert.deepEqual(withPrivacyExceptions(rule(), 'always', ['a', 'c', 'e']), { mode: 'contacts', alwaysShareWith: ['a', 'c', 'e'], neverShareWith: ['d'] })
  assert.deepEqual(withPrivacyExceptions(rule(), 'never', ['b']), { mode: 'contacts', alwaysShareWith: ['a'], neverShareWith: ['b'] })
  assert.deepEqual(withPrivacyExceptions(rule(), 'never', ['x', 'x', '']), { mode: 'contacts', alwaysShareWith: ['a', 'b'], neverShareWith: ['x'] })
  assert.equal(privacyExceptionMax, 200)
  const many = Array.from({ length: 250 }, (_, index) => `u${index}`)
  assert.equal(withPrivacyExceptions(rule(), 'always', many).alwaysShareWith.length, 200)
  // What is saved passes the window's own check.
  assert.doesNotThrow(() => privacyRule(withPrivacyExceptions(rule(), 'always', many)))
})

test('a rule is unchanged when its mode and both lists hold the same, in any order', () => {
  assert.equal(samePrivacyRule(rule(), rule({ alwaysShareWith: ['b', 'a'] })), true)
  assert.equal(samePrivacyRule(rule(), rule({ mode: 'nobody' })), false)
  assert.equal(samePrivacyRule(rule(), rule({ neverShareWith: ['c'] })), false)
  assert.equal(samePrivacyRule(rule(), rule({ alwaysShareWith: ['a', 'b', 'e'] })), false)
})

test('the box: «예외» with the two rows, each opening the contact picker; saved with the mode by «저장»', () => {
  const box = readFileSync('src/renderer/src/settings/security-boxes.tsx', 'utf8')
  assert.match(box, /lastSeen: \{[^\n]*always: tr\('항상 공유'\), never: tr\('절대 공유하지 않음'\)/)
  assert.match(box, /forwards: \{[^}]*always: tr\('항상 허용'\), never: tr\('절대 허용 안 함'\)/)
  assert.match(box, /<div className="section-label">\{tr\('예외'\)\}<\/div>/)
  assert.match(box, /function PrivacyExceptionsBox\(/)
  assert.match(box, /<PeerPicker accountUid=\{accountUid\} selected=\{selected\} max=\{privacyExceptionMax\}/)
  assert.match(box, /disabled=\{!draft \|\| busy \|\| samePrivacyRule\(draft, value!\)\}/)
  assert.match(box, /window\.morse\.setPrivacyRule\(accountUid, privacyKey, draft\)/)
  assert.doesNotMatch(box, /그대로 유지됩니다/)
  for (const key of ['예외', '항상 공유', '절대 공유하지 않음', '항상 허용', '절대 허용 안 함', '없음']) {
    assert.ok(key in en, key); assert.ok(key in ru, key)
  }
})
