import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { AuthenticationController, type AuthenticatedAccountHooks, type AuthenticationSeams } from '../../src/main/auth/controller'
import type { DesktopAuthConfiguration } from '../../src/main/auth/contracts'
import { CredentialVault } from '../../src/main/auth/credential-vault'

// #868: no answer came to making an account, and the same ID is asked for again. «Already used» may then be this very account, made by the try whose
// answer was lost: its own code opens it (contract: reports/server/2026-12-24-586-signup-again.md §2).
const appId = '1:123713400904:web:test'
class FakeSocket extends EventEmitter {
  connected = false
  io = { engine: { transport: { name: 'websocket', writable: true }, once: () => {} } }
  connect(): this { return this }
  disconnect(): this { return this }
}
type Data = { userId?: string; displayName?: string; backupCode: string; publicKey?: string }
type Answer = (data: Data) => Response
const json = (status: number, body: object): Response => new Response(JSON.stringify(body), { status })
const lost: Answer = () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } }) }
const taken: Answer = () => json(409, { error: { status: 'ALREADY_EXISTS', message: 'taken' } })
const refused = (status: number, name: string): Answer => () => json(status, { error: { status: name, message: name } })
const opens = (userId = 'abcd2345'): Answer => () => json(200, { result: { uid: 'madeUid', userId, displayName: '민지', token: 'custom' } })

function rig(makes: Answer[], opened: Answer[] = []) {
  const vault = new CredentialVault(mkdtempSync(join(tmpdir(), 'morse-868-')))
  const asked: Data[] = [], tried: string[] = [], pairs: { uid: string; publicKey: string }[] = []
  const configuration: DesktopAuthConfiguration = { apiKey: 'key', appId, projectId: 'talky-a38c3', projectNumber: '123713400904', platform: process.platform === 'win32' ? 'Windows' : 'macOS',
    proof: { getProof: async () => ({ token: 'proof', appId, expiresAt: Date.now() + 3600000 }) } }
  const hooks: AuthenticatedAccountHooks = { activated: () => {}, connection: () => {}, closed: () => {}, notificationHint: () => {}, reactionUpdated: () => {} }
  const seams: AuthenticationSeams = { openSocket: (() => new FakeSocket()) as unknown as AuthenticationSeams['openSocket'], watchSignIn: () => {} }
  const controller = new AuthenticationController(configuration, vault, '0.241.99', () => {}, hooks, null, null, seams)
  const identity = (controller as unknown as { identity: { saveKeypair: (uid: string, pair: { publicKey: string }) => Promise<void> } }).identity
  identity.saveKeypair = async (uid, pair) => { pairs.push({ uid, publicKey: pair.publicKey }) }
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    const name = String(url).split('/').at(-1), data = (JSON.parse(String(init.body)) as { data: Data }).data
    if (name === 'createAccountWithCustomToken') { asked.push(data); return makes.shift()!(data) }
    if (name === 'verifyBackupCode') { tried.push(data.backupCode); return opened.shift()!(data) }
    return lost(data)
  }) as typeof fetch
  return { vault, asked, tried, pairs, controller, make: (id = 'abcd2345') => controller.createAccount(id, '민지'), kept: async () => (await vault.shownCodes()).map(entry => [entry.uid.startsWith('signup-') ? 'waiting' : entry.uid, entry.code, entry.unsure]) }
}

test('the same ID again is asked for with what the first try sent; «already used» is then opened with that code', async () => {
  const r = rig([lost, taken], [opens()])
  const first = await r.make(); assert.equal(first?.unsure, true)
  await r.vault.dropShown(entry => entry.code === first!.backupCode) // «written down» was pressed in between
  const again = await r.make()
  assert.deepEqual([r.asked[1]!.backupCode, r.asked[1]!.publicKey], [r.asked[0]!.backupCode, r.asked[0]!.publicKey])
  assert.deepEqual(r.tried, [first!.backupCode])
  assert.deepEqual(again, { userId: 'abcd2345', backupCode: first!.backupCode, connected: false }, 'the account is there; the sign-in after it was cut')
  assert.deepEqual(await r.kept(), [['madeUid', first!.backupCode, undefined]])
  assert.deepEqual(r.pairs, [{ uid: 'madeUid', publicKey: r.asked[0]!.publicKey }], 'with the key it was made with')
  await r.controller.close()
})

test('a code that opens nothing: the ID is someone else’s, and nothing is left of the try', async () => {
  const r = rig([lost, taken, taken], [refused(403, 'PERMISSION_DENIED')])
  await r.make(); assert.equal(await r.make(), null)
  assert.match(r.controller.snapshot.message, /이미/); assert.deepEqual(await r.kept(), [])
  assert.equal(await r.make(), null); assert.equal(r.tried.length, 1, 'and is not tried again'); assert.notEqual(r.asked[2]!.backupCode, r.asked[0]!.backupCode)
  await r.controller.close()
})

test('nobody knows yet: the code could not be tried, or the second try was refused for something else. It stays, and is shown', async () => {
  for (const [second, opened] of [[taken, [lost]], [taken, [refused(429, 'RESOURCE_EXHAUSTED')]], [taken, [opens('other999')]], [refused(429, 'RESOURCE_EXHAUSTED'), []], [lost, []]] as [Answer, Answer[]][]) {
    const r = rig([lost, second, taken], [...opened, opens()]), first = await r.make(), again = await r.make()
    assert.deepEqual(again, first); assert.deepEqual(await r.kept(), [['waiting', first!.backupCode, true]])
    assert.equal((await r.make())?.unsure, undefined, 'the next press finds the account'); await r.controller.close()
  }
})

test('another ID, or an ID never asked for here: «already used» is the answer, no code is tried', async () => {
  const r = rig([lost, taken, taken]), first = await r.make()
  assert.equal(await r.make('wxyz6789'), null); assert.notEqual(r.asked[1]!.backupCode, first!.backupCode); assert.deepEqual(r.tried, [])
  assert.deepEqual(await r.kept(), [['waiting', first!.backupCode, true]], 'the first one’s code stays'); await r.controller.close()
  const fresh = rig([taken]); assert.equal(await fresh.make(), null); assert.deepEqual(fresh.tried, []); await fresh.controller.close()
})
