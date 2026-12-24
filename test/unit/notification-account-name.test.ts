import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { noticeAccountName, withTargetAccount } from '../../src/shared/notification-account'

// backlog #65, Desktop's part (deep queue 11-28 덧 — P2, app only, S): with more than one account signed in here, a
// notification's title says which account it came to, as tdesktop's Manager::addTargetAccountName does
// (window/notifications_manager.cpp:1246-1265, used for every native notification's title :1580): «title ➜ account»
// (accountNameSeparator :1274-1276), nothing added with one account. tdesktop takes the username first; a Morse ID is
// most often the 8 letters given at sign-up, so the account's name goes first and the ID only when there is no name of
// its own — as iOS's banner since 6f9e0d20 (MorseNotificationRecipientAccount.accountName).

test('the account\'s name: its own name, else its ID', () => {
  assert.equal(noticeAccountName({ userId: 'k7mzq2xa', displayName: '민수' }), '민수')
  assert.equal(noticeAccountName({ userId: 'k7mzq2xa', displayName: '  민수 회사 ' }), '민수 회사')
  assert.equal(noticeAccountName({ userId: 'k7mzq2xa', displayName: 'k7mzq2xa' }), 'k7mzq2xa', 'the name still the ID')
  assert.equal(noticeAccountName({ userId: 'k7mzq2xa', displayName: '' }), 'k7mzq2xa')
  assert.equal(noticeAccountName({ userId: '', displayName: '' }), '')
  assert.equal(noticeAccountName({ userId: 'k7mzq2xa', displayName: '민\n수' }), '민 수', 'no line breaks into a title')
})

test('added only when another account is signed in here', () => {
  const account = { userId: 'k7mzq2xa', displayName: '민수' }
  assert.equal(withTargetAccount('친구', account, true), '친구 ➜ 민수')
  assert.equal(withTargetAccount('친구', account, false), '친구')
  assert.equal(withTargetAccount('Morse', account, true), 'Morse ➜ 민수', 'the words hidden: still which account (tdesktop adds it to its own title too)')
  assert.equal(withTargetAccount('친구', null, true), '친구')
  assert.equal(withTargetAccount('친구', { userId: '', displayName: '' }, true), '친구')
})

test('the wiring: every notification of an account goes through its host\'s show, which adds the name', () => {
  const index = readFileSync('src/main/index.ts', 'utf8')
  // With or without the notification's actions (backlog #56 adds them), the title goes through withTargetAccount.
  assert.match(index, /notifications\.show\(uid, \{ \.\.\.content, title: withTargetAccount\(content\.title, accounts\.get\(uid\)\?\.account \?\? null, accounts\.all\.some\(session => session\.profile\.uid !== uid\)\) \}, click, dismiss/)
  assert.doesNotMatch(index, /notifications\.show\(uid, content,/)
})
