import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { privacyKeys, privacyModeOfWire, privacyWireMode } from '../../src/shared/account-tools'
import { privacyDefaultMode } from '../../src/shared/group-add-privacy'
import { PhotoAddresses } from '../../src/main/accounts/photo-addresses'
import { quickReactionInput, quickReactionValue } from '../../src/shared/reaction-settings'

// Review 12-03 15:3x (reports/desktop/2026-12-03-0315-parity.md §0 · §6): three Desktop fixes from the three-app table.
// ★1 #170 B: the picture rule went to syncPrivacySettings as a bare string, which the server skips (it takes an object,
//    functions index.js:3042) — never saved; it was read from publicProfiles. Now it is one more privacy key, «photo»:
//    users/{uid}.privacy.photo read and {mode, alwaysShareWith, neverShareWith} sent, with the two exception lists, as
//    Android · iOS; its mode on the wire is «everyone» (B153), the box's «everybody».
// ★2 #170: the switch read on once is remembered per account across restarts (Android AccountPhotoVisibility · iOS
//    UserDefaults): a run whose switch read fails from the start no longer draws the document's address.
// #10 D12: a quick reaction with spaces at either end is refused and read as 👍 (Android QuickReactionTest :23 · :28).
const src = (path: string) => readFileSync(path, 'utf8')

test('F-1 the picture rule is a privacy key: «everyone» on the wire, contacts when nothing is stored', () => {
  assert.ok((privacyKeys as readonly string[]).includes('photo'))
  assert.equal(privacyModeOfWire('photo', 'everyone'), 'everybody')
  assert.equal(privacyModeOfWire('photo', 'everybody'), null, 'not the picture rule\'s word')
  assert.equal(privacyModeOfWire('photo', 'nobody'), 'nobody')
  assert.equal(privacyWireMode('photo', 'everybody'), 'everyone')
  assert.equal(privacyWireMode('photo', 'contacts'), 'contacts')
  assert.equal(privacyWireMode('lastSeen', 'everybody'), 'everybody')
  assert.equal(privacyModeOfWire('lastSeen', 'everybody'), 'everybody')
  assert.equal(privacyDefaultMode('photo'), 'contacts')
})

test('F-2 wired: read from users.privacy, sent as an object, an old server said so; the row opens the rule box', () => {
  const tools = src('src/main/api/account-tools.ts')
  assert.match(tools, /privacyModeOfWire\(key, rule\?\.mode\?\.stringValue\)/)
  assert.match(tools, /\{ mode: privacyWireMode\(key, value\.mode\), alwaysShareWith: value\.alwaysShareWith, neverShareWith: value\.neverShareWith \}/)
  assert.match(tools, /\(key === 'groupAdds' \|\| key === 'photo'\) && inviteAddBackAnswer\(result\) === 'unsupported'/)
  assert.doesNotMatch(tools, /photoPrivacy: value \}/)
  assert.doesNotMatch(tools, /publicProfiles\/\$\{this\.uid\}/, 'not read from the public copy')
  assert.match(src('src/renderer/src/settings/settings-box.tsx'), /showPrivacyRuleBox\(accountUid, 'photo'\)/)
  assert.doesNotMatch(src('src/main/index.ts'), /handle\('set-photo-privacy'/)
})

test('F-3 the switch read on once is remembered: a failed read later (or after a restart) keeps the rule on', async () => {
  const written: boolean[] = []
  const memory = (on: boolean) => ({ read: async () => on, write: (value: boolean) => { written.push(value) } })
  const remembered = new PhotoAddresses('me', async () => ({ photos: [] }), async () => null, () => 0, memory(true))
  assert.deepEqual(await remembered.get('a'), { kind: 'unknown' }, 'not the document')
  const never = new PhotoAddresses('me', async () => ({ photos: [] }), async () => null, () => 0, memory(false))
  assert.equal(await never.get('a'), null, 'never on: as before')
  const states = [true, false]
  const turning = new PhotoAddresses('me', async () => ({ photos: [] }), async () => states.shift() ?? null, () => 0, memory(false))
  await turning.get('a'); await turning.get('b')
  assert.deepEqual(written, [true, false])
})

test('F-4 the memory lives in the account\'s store and goes with the account', () => {
  const worker = src('src/main/storage/delivery-worker.ts')
  assert.match(worker, /CREATE TABLE IF NOT EXISTS switch_memory \(name TEXT PRIMARY KEY, on_at REAL NOT NULL\)/)
  assert.equal((worker.match(/DELETE FROM switch_memory;/g) ?? []).length, 2, 'both account-change wipes')
  assert.match(src('src/main/accounts/session.ts'), /photoAddresses = new PhotoAddresses\([\s\S]{0,400}switchMemory\('profile_photo_privacy'\)(?:, \(uid, address\) => [^\n]*)?\)/)
})

test('F-5 a quick reaction with spaces at either end is refused and read as 👍', () => {
  assert.throws(() => quickReactionInput(' 🔥'))
  assert.throws(() => quickReactionInput('🔥 '))
  assert.equal(quickReactionInput('🔥'), '🔥')
  assert.equal(quickReactionValue(' 🔥'), null)
  assert.equal(quickReactionValue('❤️'), '❤️')
})
