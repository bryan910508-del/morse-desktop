import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { ForgottenAccounts, type ForgottenStore } from '../../src/main/accounts/forgotten-accounts'

// Self-review #6 (reports/desktop/2026-11-12-1217-self-review.md, review 21:3x): an account purged from this Desktop
// waited in main's memory for the window to forget its archive place (B594 덧). An app that ended before the window took
// it lost the list, and the old choice came back on the next sign-in. The list is now kept in a file until taken, and an
// account signed in again leaves it.
function disk(initial: string | null = null): ForgottenStore & { text: string | null; writes: number } {
  const store = { text: initial, writes: 0, read: () => store.text, write: (text: string) => { store.text = text; store.writes++ } }
  return store
}

test('a purged account stays on disk until the window takes it, across a restart', () => {
  const file = disk()
  const first = new ForgottenAccounts(file)
  first.add('uidA')
  assert.deepEqual(JSON.parse(file.text!), ['uidA'], 'written at once')
  // The app ends before the window took it; the next run reads it back.
  const next = new ForgottenAccounts(file)
  assert.deepEqual(next.take(), ['uidA'])
  assert.deepEqual(JSON.parse(file.text!), [], 'taken: gone from disk')
  assert.deepEqual(new ForgottenAccounts(file).take(), [], 'and not again')
})

test('an account that signs in again before the window took it is not wiped', () => {
  const file = disk()
  const accounts = new ForgottenAccounts(file)
  accounts.add('uidA'); accounts.add('uidB')
  accounts.signedIn('uidA')
  assert.deepEqual(accounts.take(), ['uidB'])
  assert.deepEqual(new ForgottenAccounts(file).take(), [])
  const writes = file.writes
  accounts.signedIn('uidC')
  assert.equal(file.writes, writes, 'an account not in the list writes nothing')
})

test('a damaged or foreign file forgets nothing, and odd entries are skipped', () => {
  assert.deepEqual(new ForgottenAccounts(disk('not json')).take(), [])
  assert.deepEqual(new ForgottenAccounts(disk('{"a":1}')).take(), [])
  assert.deepEqual(new ForgottenAccounts(disk('["ok_1", 3, "../x", "", "ok-2"]')).take(), ['ok_1', 'ok-2'])
  const failing = { read: () => null, write: () => { throw new Error('disk full') } }
  const kept = new ForgottenAccounts(failing)
  kept.add('uidA')
  assert.deepEqual(kept.take(), ['uidA'], 'kept in memory for this run when the file cannot be written')
})

test('main keeps the list in the user data folder, adds on a purge, drops on sign-in, and hands it to the window', () => {
  const main = readFileSync('src/main/index.ts', 'utf8')
  assert.match(main, /forgottenAccounts = new ForgottenAccounts\(fileStore\(join\(app\.getPath\('userData'\), 'forgotten-accounts\.json'\)\)\)/)
  assert.match(main, /function forgetAccountWindowValues\(uid: string\): void \{\n\s+forgottenAccounts\?\.add\(uid\)/)
  assert.match(main, /handle\('take-forgotten-accounts', \(\) => forgottenAccounts\?\.take\(\) \?\? \[\]\)/)
  const activated = main.slice(main.indexOf('activated: (profile, credentials, makeActive) => {'), main.indexOf('activated: (profile, credentials, makeActive) => {') + 400)
  assert.match(activated, /forgottenAccounts\?\.signedIn\(profile\.uid\)/)
})
