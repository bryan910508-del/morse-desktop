import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import promises, { mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import { safeStorage } from 'electron'
import { AuthenticationFailure, type SavedCredential } from '../../src/main/auth/contracts'
import { CredentialVault } from '../../src/main/auth/credential-vault'
import { SettingsStore } from '../../src/main/platform/settings'
import { defaultPreferences } from '../../src/shared/model'

// The hunt of 12-27 (handoff/hunt-unread-is-not-absent-1227.md): what could not be read for a moment is not «there is none». Read as none, it
// was written over or thrown away. Electron 44's own words for a keychain that does not answer now, and for a record that will never open.
const later = 'Error while decrypting the ciphertext provided to safeStorage.decryptStringAsync. safeStorage.decryptStringAsync is temporarily unavailable. Please try again.'
const never = 'Error while decrypting the ciphertext provided to safeStorage.decryptStringAsync.'
async function keychainSays<T>(words: string, work: () => Promise<T>): Promise<T> {
  const store = safeStorage as unknown as { decryptStringAsync: unknown }, before = store.decryptStringAsync
  store.decryptStringAsync = async () => { throw new Error(words) }
  try { return await work() } finally { store.decryptStringAsync = before }
}
const refusedAs = (code: string) => (error: unknown) => error instanceof AuthenticationFailure && error.code === code
// A file another program holds: it is there, and reading it is refused until the answer is called. Taking its rights away (chmod) does that on a Mac
// alone — on Windows it is read all the same and only cannot be replaced (windows-check of 12-29).
function held(path: string): () => void {
  const read = promises.readFile
  promises.readFile = (async (...asked: Parameters<typeof read>) => {
    if (asked[0] === path) throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' })
    return read(...asked)
  }) as typeof read
  return () => { promises.readFile = read }
}
const place = () => mkdtempSync(join(tmpdir(), 'morse-unread-'))
const saved = (uid: string): SavedCredential => ({ version: 1, profile: { uid, userId: uid, displayName: uid }, sessionId: 'session-0001', refreshToken: 'r1', authTime: 1700000000 })

test('a keychain that does not answer now is asked again; only a record that will never open says «remove it and sign in again»', async () => {
  const vault = new CredentialVault(place())
  await vault.save(saved('u1'))
  await keychainSays(later, () => assert.rejects(vault.read('u1'), refusedAs('storage')))
  await keychainSays(never, () => assert.rejects(vault.read('u1'), refusedAs('vault-unreadable')))
  assert.equal((await vault.read('u1'))?.refreshToken, 'r1')
})
test('the sessions still to be ended and the codes still shown stay when they cannot be read now', async () => {
  const vault = new CredentialVault(place())
  await vault.saveEndingSessions([{ uid: 'u1', sessionId: 'session-0002', refreshToken: 'r2', authTime: 1700000000 }])
  await vault.keepShown({ uid: 'u1', code: 'CODE-ONE', userId: 'one' })
  await keychainSays(later, async () => {
    await assert.rejects(vault.endingSessions(), refusedAs('storage'))
    await assert.rejects(vault.keepShown({ uid: 'u2', code: 'CODE-TWO', userId: 'two' }), refusedAs('storage'), 'the first account\'s code is not written over')
  })
  assert.equal((await vault.endingSessions()).length, 1)
  assert.deepEqual((await vault.shownCodes()).map(entry => entry.code), ['CODE-ONE'])
  await keychainSays(never, async () => assert.deepEqual(await vault.endingSessions(), [], 'one that will never open is none, as before'))
})
test('the order of the accounts is not written anew from a list that could not be read', async () => {
  const directory = place(), vault = new CredentialVault(directory), index = join(directory, 'accounts.json')
  for (const uid of ['u3', 'u1', 'u2']) await vault.save(saved(uid))
  await vault.setActive('u1')
  const letGo = held(index)
  try { await vault.setActive('u2') } finally { letGo() }
  assert.deepEqual(await vault.list(), ['u3', 'u1', 'u2'])
})

const settingsFile = async (): Promise<{ directory: string; path: string; written: string }> => {
  const directory = place(), path = join(directory, 'preferences.json'), written = JSON.stringify({ version: 1, preferences: { theme: 'dark', chatTheme: 'classic', messageFontSize: 17 } })
  await mkdir(directory, { recursive: true }); await writeFile(path, written)
  return { directory, path, written }
}
test('settings held by another program for a moment are waited for', async () => {
  const { directory, path } = await settingsFile(), settings = new SettingsStore(directory)
  setTimeout(held(path), 150)
  await settings.load()
  assert.equal(settings.preferences.theme, 'dark'); assert.equal(settings.preferences.messageFontSize, 17)
})
test('settings that cannot be read are not written over: read again before the next change', async () => {
  const { directory, path, written } = await settingsFile(), settings = new SettingsStore(directory)
  const letGo = held(path)
  try {
    await settings.load()
    assert.equal(settings.preferences.theme, 'system', 'the app opens all the same')
    await assert.rejects(settings.saveWindow({ x: 1, y: 2, width: 800, height: 600 }), 'the window\'s place alone is no reason to put the file aside')
  } finally { letGo() }
  assert.equal(readFileSync(path, 'utf8'), written)
  await settings.update({ messageFontSize: 18 })
  assert.equal(settings.preferences.theme, 'dark'); assert.equal(settings.preferences.messageFontSize, 18)
  const again = new SettingsStore(directory); await again.load()
  assert.equal(again.preferences.theme, 'dark'); assert.equal(again.preferences.messageFontSize, 18)
})
test('settings not read yet keep to the private side, are read again by themselves, and the app is told', async () => {
  const directory = place(), path = join(directory, 'preferences.json')
  await writeFile(path, JSON.stringify({ version: 1, preferences: { theme: 'dark', chatTheme: 'classic', showNotificationPreview: true, showNotificationName: true, storyStealth: false, sendTypingIndicator: true, autoStart: true } }))
  const settings = new SettingsStore(directory, () => 40)
  let told = 0; const came = new Promise<void>(resolve => settings.onRead(() => { told++; resolve() }))
  const letGo = held(path)
  try {
    await settings.load()
    const { showNotificationPreview, showNotificationName, storyStealth, sendTypingIndicator, cacheLimits } = settings.preferences
    assert.deepEqual({ showNotificationPreview, showNotificationName, storyStealth, sendTypingIndicator }, { showNotificationPreview: false, showNotificationName: false, storyStealth: true, sendTypingIndicator: false })
    assert.equal(cacheLimits.days, 0, 'nothing kept is thrown away for its age')
    assert.equal(settings.waiting, true); assert.equal(told, 0)
  } finally { letGo() }
  const kept = setTimeout(() => {}, 5000)
  await came; clearTimeout(kept)
  assert.equal(settings.waiting, false); assert.equal(settings.preferences.theme, 'dark')
  assert.equal(settings.preferences.showNotificationPreview, true); assert.equal(settings.preferences.storyStealth, false); assert.equal(settings.preferences.autoStart, true)
  await new Promise(resolve => setTimeout(resolve, 120)); assert.equal(told, 1, 'once')
})
test('a start by Windows whose settings cannot be read keeps its entry and opens; settings read later reach every part of the app', () => {
  const index = readFileSync('src/main/index.ts', 'utf8')
  assert.match(index, /autoStart: settings\.waiting \|\| settings\.preferences\.autoStart,/)
  assert.match(index, /await settings\.load\(\)\n\s+settings\.onRead\(\(\) => \{ void preferencesApplied\(settings\.preferences\)/)
})
test('settings that never open: a change the person makes holds, and the file goes aside whole', async () => {
  const { directory, path, written } = await settingsFile(), settings = new SettingsStore(directory)
  const letGo = held(path)
  try { await settings.load(); await settings.update({ messageFontSize: 18 }) } finally { letGo() }
  const aside = join(directory, 'preferences-unreadable.json')
  assert.ok(existsSync(aside)); assert.equal(readFileSync(aside, 'utf8'), written)
  const again = new SettingsStore(directory); await again.load()
  assert.equal(again.preferences.messageFontSize, 18)
  const { storyStealth, sendTypingIndicator, cacheLimits } = again.preferences, first = defaultPreferences
  assert.deepEqual({ storyStealth, sendTypingIndicator, cacheLimits }, { storyStealth: first.storyStealth, sendTypingIndicator: first.sendTypingIndicator, cacheLimits: first.cacheLimits },
    'what stood in for the file meanwhile is not written as their choice')
})

test('a store of this account whose sign-in before could not be read is still its own, and stays', async () => {
  const { keepsStore, unreadScope } = await import('../../src/main/storage/store-owner')
  const db = new Database(':memory:'); db.exec('CREATE TABLE owner (scope TEXT NOT NULL)')
  db.prepare('INSERT INTO owner VALUES(?)').run('s:1')
  assert.equal(keepsStore(db, 's:2', []), false)
  assert.equal(keepsStore(db, 's:2', [unreadScope]), true)
  assert.equal((db.prepare('SELECT scope FROM owner').get() as { scope: string }).scope, 's:2')
  const vault = new CredentialVault(place())
  await vault.save({ ...saved('u1'), earlierScopes: [unreadScope] })
  assert.deepEqual((await vault.read('u1'))?.earlierScopes, [unreadScope], 'kept with the record')
})
