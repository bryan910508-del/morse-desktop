import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import { AuthenticationController, type AuthenticatedAccountHooks, type AuthenticationSeams } from '../../src/main/auth/controller'
import { AuthenticationFailure, type DesktopAuthConfiguration, type SavedCredential } from '../../src/main/auth/contracts'
import type { CredentialVault } from '../../src/main/auth/credential-vault'
import type { AccountAuthorization } from '../../src/main/messaging/outbox'
import type { watchSignIn } from '../../src/main/auth/sign-in-watch'

// #715: signing in again to an account this device still had, only disconnected, emptied its store — unsent messages, drafts,
// bookmarks, reminders: the store is written under «session:sign-in time», and a new sign-in has a new time.
const uid = 'u1', sessionId = 'session-0001', projectId = 'talky-a38c3', appId = '1:123713400904:web:test', oldTime = 1700000000, newTime = 1700009999
const base64 = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')
const idToken = (time: number) => `${base64({ alg: 'none' })}.${base64({ sub: uid, aud: projectId, iss: `https://securetoken.google.com/${projectId}`, morseAuthTime: time, exp: Math.floor(Date.now() / 1000) + 3600 })}.sig`
const configuration: DesktopAuthConfiguration = { apiKey: 'key', appId, projectId, projectNumber: '123713400904', platform: process.platform === 'win32' ? 'Windows' : 'macOS',
  proof: { getProof: async () => ({ token: 'proof', appId, expiresAt: Date.now() + 3600000 }) } }
class FakeSocket extends EventEmitter {
  connected = false
  io = { engine: { transport: { name: 'websocket', writable: true }, once: () => {} } }
  connect(): this { return this }
  disconnect(): this { this.connected = false; return this }
  override emit(event: string, ...args: unknown[]): boolean { return event === 'register' ? true : super.emit(event, ...args) }
}
const profile = { uid, userId: 'minji', displayName: '민지' }
const saved: SavedCredential = { version: 1, profile, sessionId, refreshToken: 'r1', authTime: oldTime }
type Opened = Pick<AccountAuthorization, 'storageScope'> & { earlierScopes?: readonly string[] }
function rig(stored: SavedCredential | null, hang = false, unread: string | null = null, saves = Number.POSITIVE_INFINITY) {
  const opened: Opened[] = [], closed: boolean[] = []
  let record = stored
  const vault = { location: '/nowhere', ready: async () => {}, read: async () => { if (unread) throw new AuthenticationFailure(unread as 'storage'); return record && { ...record } }, save: async (next: SavedCredential) => { if (saves-- <= 0) { starting(); await new Promise(resolve => setTimeout(resolve, 50)) } record = { ...next } },
    remove: async () => { record = null }, flush: async () => {} } as unknown as CredentialVault
  const hooks = { activated: (_profile: unknown, credentials: AccountAuthorization) => { opened.push(credentials) }, connection: () => {}, closed: (_uid: string, purge: boolean) => { closed.push(purge) }, notificationHint: () => {}, reactionUpdated: () => {},
    endSession: async () => {}, endSessionsNow: () => {} } as unknown as AuthenticatedAccountHooks
  const seams: AuthenticationSeams = { openSocket: (() => new FakeSocket()) as unknown as AuthenticationSeams['openSocket'], watchSignIn: (() => {}) as unknown as typeof watchSignIn }
  const controller = new AuthenticationController(configuration, vault, '0.241.63', () => {}, hooks, unread ? null : uid, null, seams)
  let starting = () => {}
  const started = new Promise<void>(resolve => { starting = resolve })
  Object.assign(controller as unknown as Record<string, unknown>, { identity: { sessionId: async (_uid: string, previous?: string) => previous ?? sessionId } })
  Object.assign((controller as unknown as { api: Record<string, unknown> }).api, {
    verifyBackupCode: async () => ({ profile, customToken: 'custom' }), exchange: async () => ({ idToken: idToken(newTime), refreshToken: 'r9', uid, authTime: newTime, expiresAt: Date.now() + 3600000 }),
    startSession: async (_token: string, _session: string, _version: string, _provider: string, signal: AbortSignal) => {
      if (saves > 1) starting()
      if (hang) await new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))))
    } })
  return { controller, opened, closed, started, record: () => record }
}
const code = 'ABCD-EFGH-JKLM-NPQR-STUV-WXYZ-2345-6789'
const signIn = async (controller: AuthenticationController) => controller.signIn(code)

test('a sign-in over a saved account says which store was its own', async () => {
  const { controller, opened, record } = rig({ ...saved })
  await signIn(controller)
  assert.equal(opened[0]?.storageScope, `${sessionId}:${newTime}`)
  assert.deepEqual(opened[0]?.earlierScopes, [`${sessionId}:${oldTime}`])
  assert.deepEqual((record() as { earlierScopes?: string[] }).earlierScopes, [`${sessionId}:${oldTime}`], 'kept with the record: the store may be opened only after a restart')
  await controller.close()
})
test('an account signed out, its record gone, has no earlier store', async () => {
  const { controller, opened } = rig(null)
  await signIn(controller)
  assert.equal(opened[0]?.storageScope, `${sessionId}:${newTime}`); assert.equal(opened[0]?.earlierScopes, undefined)
  await controller.close()
})
test('a sign-in over a saved account that is cancelled leaves the account; a new one\'s goes', async () => {
  for (const [before, stays] of [[{ ...saved }, true], [null, false]] as const) {
    const { controller, started, record } = rig(before, true)
    const task = signIn(controller).catch(() => {})
    await started; await controller.cancel(); await task
    assert.equal(record() !== null, stays)
    await controller.close()
  }
})
// The hunt of 12-27: a saved sign-in that could not be read was taken for none, so a cancel removed it with its kept recovery code, and the store was emptied.
test('a sign-in over a saved account that cannot be read now is not a new one', async () => {
  const { unreadScope } = await import('../../src/main/storage/store-owner')
  for (const why of ['storage', 'vault-unreadable']) {
    const cancelled = rig({ ...saved }, true, why)
    const task = signIn(cancelled.controller).catch(() => {})
    await cancelled.started; await cancelled.controller.cancel(); await task
    assert.notEqual(cancelled.record(), null, 'a cancel leaves the account')
    await cancelled.controller.close()
    const done = rig({ ...saved }, false, why)
    await signIn(done.controller)
    assert.deepEqual(done.opened[0]?.earlierScopes, [unreadScope], 'and its store stays')
    await done.controller.close()
  }
  const controller = readFileSync('src/main/auth/controller.ts', 'utf8')
  assert.equal(controller.match(/vault\.read\([^)]*\)\.catch\(\(\) => null\)/g)?.length, 1, 'only the sign-out reads one that way')
})
// The hunt of 12-27: cut off between the server's yes and the account's opening, it was closed as a signed-out one is, and what the window keeps for it went.
test('a sign-in cut off while it is being written down is not a sign-out', async () => {
  const { controller, started, closed, record } = rig({ ...saved }, false, null, 1)
  const task = signIn(controller).catch(() => {})
  await started; await controller.cancel(); await task
  assert.deepEqual(closed, [false]); assert.notEqual(record(), null)
  await controller.close()
})
test('a store under the sign-in before is taken over as it is; another one is not', async () => {
  const { keepsStore } = await import('../../src/main/storage/store-owner')
  const db = new Database(':memory:'); db.exec('CREATE TABLE owner (scope TEXT NOT NULL)')
  const scope = () => (db.prepare('SELECT scope FROM owner').get() as { scope: string } | undefined)?.scope
  assert.equal(keepsStore(db, 's:2', ['s:1']), false, 'a store with no owner is new')
  db.prepare('INSERT INTO owner VALUES(?)').run('s:1')
  assert.equal(keepsStore(db, 's:9', []), false); assert.equal(scope(), 's:1')
  assert.equal(keepsStore(db, 's:2', ['s:x', 's:1']), true); assert.equal(scope(), 's:2')
  assert.equal(keepsStore(db, 's:2', []), true)
  const worker = readFileSync('src/main/storage/delivery-worker.ts', 'utf8')
  assert.match(worker, /if \(!keepsStore\(db, scope, earlier\)\) \{\n\s*db\.exec\('[^']*DELETE FROM field_drafts;/)
  assert.match(readFileSync('src/main/messaging/outbox.ts', 'utf8'), /new DeliveryRepository\(directory, uid, auth\.storageScope, undefined, auth\.earlierScopes[,)]/)
})
test('several sign-ins before the store opens are all remembered, newest first, once each', async () => {
  const { earlierScopesOf } = await import('../../src/main/auth/contracts')
  const at = (time: number, earlierScopes?: string[]): SavedCredential => ({ ...saved, authTime: time, ...(earlierScopes ? { earlierScopes } : {}) })
  assert.deepEqual(earlierScopesOf(at(2, [`${sessionId}:1`, `${sessionId}:2`]), at(3)), { earlierScopes: [`${sessionId}:2`, `${sessionId}:1`] })
  assert.deepEqual(earlierScopesOf(at(2), at(2)), {})
  assert.deepEqual(earlierScopesOf({ ...at(2), profile: { ...profile, uid: 'u2' } }, at(3)), {}, 'another account\'s is not')
  assert.equal(earlierScopesOf(at(99, Array.from({ length: 40 }, (_, i) => `${sessionId}:${i + 1}`)), at(100)).earlierScopes?.length, 16)
  const vault = readFileSync('src/main/auth/credential-vault.ts', 'utf8')
  assert.match(vault, /\.\.\.\(earlierScopes\.length \? \{ earlierScopes \} : \{\}\)/)
})
