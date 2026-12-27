import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { AuthenticationController, type AuthenticatedAccountHooks, type AuthenticationSeams } from '../../src/main/auth/controller'
import { AuthenticationFailure, type DesktopAuthConfiguration } from '../../src/main/auth/contracts'
import { CredentialVault } from '../../src/main/auth/credential-vault'

// #830: the recovery code of a new account is made here and is the only way into it. It was kept once the server had answered: with the answer lost there
// was an account nobody could open, its ID taken. Now it is kept before the server is asked, and shown when nobody knows whether the account is there.
const appId = '1:123713400904:web:test'
class FakeSocket extends EventEmitter {
  connected = false
  io = { engine: { transport: { name: 'websocket', writable: true }, once: () => {} } }
  connect(): this { return this }
  disconnect(): this { return this }
}
type Answer = () => Response | Promise<Response>
const json = (status: number, body: object): Response => new Response(JSON.stringify(body), { status })
const cut = (code: string): Error => Object.assign(new TypeError('fetch failed'), { cause: { code } })

function rig(answer: Answer, options: { proof?: () => Promise<never>; full?: boolean } = {}) {
  const vault = new CredentialVault(mkdtempSync(join(tmpdir(), 'morse-830-')))
  if (options.full) vault.keepShown = async () => { throw new AuthenticationFailure('storage') }
  const asked: { code: string; kept: Awaited<ReturnType<CredentialVault['shownCodes']>>; making: string | null }[] = []
  const configuration: DesktopAuthConfiguration = { apiKey: 'key', appId, projectId: 'talky-a38c3', projectNumber: '123713400904', platform: process.platform === 'win32' ? 'Windows' : 'macOS',
    proof: { getProof: options.proof ?? (async () => ({ token: 'proof', appId, expiresAt: Date.now() + 3600000 })) } }
  const hooks: AuthenticatedAccountHooks = { activated: () => {}, connection: () => {}, closed: () => {}, notificationHint: () => {}, reactionUpdated: () => {} }
  const seams: AuthenticationSeams = { openSocket: (() => new FakeSocket()) as unknown as AuthenticationSeams['openSocket'], watchSignIn: () => {} }
  const controller = new AuthenticationController(configuration, vault, '0.241.99', () => {}, hooks, null, null, seams)
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    if (!String(url).endsWith('/createAccountWithCustomToken')) throw cut('ECONNRESET')
    asked.push({ code: (JSON.parse(String(init.body)) as { data: { backupCode: string } }).data.backupCode, kept: await vault.shownCodes(), making: controller.signingUp })
    return answer()
  }) as typeof fetch
  return { vault, asked, controller, make: () => controller.createAccount('abcd2345', '민지') }
}

test('the code is kept before the server is asked, and is this request\'s to show until it is over', async () => {
  const r = rig(() => { throw cut('ECONNRESET') })
  const made = await r.make()
  assert.equal(r.asked.length, 1, 'what may have arrived is not sent twice')
  const [first] = r.asked
  assert.deepEqual(first!.kept.map(entry => [entry.code, entry.userId, entry.unsure]), [[first!.code, 'abcd2345', true]])
  assert.equal(first!.making, first!.code)
  assert.deepEqual(made, { userId: 'abcd2345', backupCode: first!.code, connected: false, unsure: true }, 'no answer: the code is shown')
  assert.equal(r.controller.signingUp, null)
  assert.deepEqual((await r.vault.shownCodes()).map(entry => [entry.code, entry.unsure]), [[first!.code, true]], 'and stays until it is written down')
  await r.controller.close()
})

test('a server that broke off, or an answer that cannot be read, is no answer either', async () => {
  for (const answer of [() => json(500, { error: { status: 'INTERNAL', message: 'INTERNAL' } }), () => json(504, {}), () => new Response('<html>', { status: 200 }), () => json(200, { result: { uid: 'newUid' } })]) {
    const r = rig(answer), made = await r.make()
    assert.equal(made?.unsure, true); assert.equal((await r.vault.shownCodes()).length, 1); await r.controller.close()
  }
})

test('refused, or never sent: there is no account, and no code is left', async () => {
  const refused = rig(() => json(409, { error: { status: 'ALREADY_EXISTS', message: 'taken' } }))
  assert.equal(await refused.make(), null); assert.deepEqual(await refused.vault.shownCodes(), []); assert.match(refused.controller.snapshot.message, /이미/); await refused.controller.close()
  const unproved = rig(() => json(200, {}), { proof: async () => { throw new AuthenticationFailure('network') } })
  assert.equal(await unproved.make(), null); assert.equal(unproved.asked.length, 0); assert.deepEqual(await unproved.vault.shownCodes(), []); await unproved.controller.close()
})

test('…no connection at all, tried again and given up: never sent', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const r = rig(() => { throw cut('ENOTFOUND') })
  let over = false; const task = r.make().finally(() => { over = true })
  // By the clock, not by turns: the vault's files take more turns on a busy computer.
  for (const began = Date.now(); !over && Date.now() - began < 30000;) { await new Promise(resolve => setImmediate(resolve)); if (r.asked.length) t.mock.timers.tick(500) }
  assert.equal(await task, null); assert.equal(r.asked.length, 4); assert.deepEqual(await r.vault.shownCodes(), [])
  t.mock.timers.reset(); await r.controller.close()
})

test('a computer that cannot keep the code does not ask for the account', async () => {
  const r = rig(() => json(200, {}), { full: true })
  assert.equal(await r.make(), null); assert.equal(r.asked.length, 0); await r.controller.close()
})

test('the account is made: its code is the account\'s now, known to be right', async () => {
  const r = rig(() => json(200, { result: { uid: 'newUid', token: 'custom' } })), made = await r.make()
  assert.equal(made?.unsure, undefined); assert.equal(made?.connected, false, 'the sign-in after it was cut')
  assert.deepEqual((await r.vault.shownCodes()).map(entry => [entry.uid, entry.code, entry.unsure]), [['newUid', r.asked[0]!.code, undefined]])
  await r.controller.close()
})

test('its box says so, now and after a restart, and not while the request is on its way', () => {
  const read = (path: string): string => readFileSync(path, 'utf8')
  assert.match(read('src/renderer/src/boxes/shown-codes.tsx'), /shown\.unsure \? signupUnsureNote\(\) : shown\.connected/)
  assert.match(read('src/renderer/src/auth/intro.tsx'), /result\.unsure \? signupUnsureNote\(\) : result\.connected/)
  assert.match(read('src/main/index.ts'), /filter\(entry => entry\.code !== making && \(/)
})
