import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { AuthenticationController, type AuthenticatedAccountHooks, type AuthenticationSeams } from '../../src/main/auth/controller'
import { AuthenticationFailure, type DesktopAuthConfiguration, type SavedCredential } from '../../src/main/auth/contracts'
import { CredentialVault } from '../../src/main/auth/credential-vault'
import { BackupCodeRotations } from '../../src/main/auth/backup-code-rotation'
import { restoreRetryKind } from '../../src/main/auth/restore-retry'
import { MorseCallableFailure } from '../../src/main/network/morse-callable'

// Loss sweep 12-23 desktop0 · desktop4 (#579) and desktop5 (#587).
const root = join(__dirname, '../../src')
const read = (path: string): string => readFileSync(join(root, path), 'utf8')
type Shown = { uid: string; code: string; userId?: string; previous?: string; expired?: boolean }
interface ShownVault { shownCodes(): Promise<Shown[]>; keepShown(entry: Shown): Promise<void>; dropShown(leaves: (entry: Shown) => boolean): Promise<void> }
const shownOf = (vault: CredentialVault): ShownVault => vault as unknown as ShownVault
const newVault = (): { vault: CredentialVault; directory: string } => {
  const directory = mkdtempSync(join(tmpdir(), 'morse-579-'))
  return { vault: new CredentialVault(directory), directory }
}

test('desktop0: a code shown is kept, sealed, across a restart until the person says it is written down', async () => {
  const { vault, directory } = newVault()
  await shownOf(vault).keepShown({ uid: 'u-one', code: 'NEW-CODE-1', userId: 'minji234' })
  await shownOf(vault).keepShown({ uid: 'u-two', code: 'NEW-CODE-2' })
  await shownOf(vault).keepShown({ uid: 'u-one', code: 'NEW-CODE-3', userId: 'minji234' })
  const again = shownOf(new CredentialVault(directory))
  assert.deepEqual((await again.shownCodes()).map(entry => [entry.uid, entry.code]), [['u-two', 'NEW-CODE-2'], ['u-one', 'NEW-CODE-3']], 'one per account, the newest')
  await again.dropShown(entry => entry.code === 'NEW-CODE-3')
  assert.deepEqual((await again.shownCodes()).map(entry => entry.code), ['NEW-CODE-2'])
  await again.dropShown(() => true)
  assert.equal(existsSync(join(directory, 'shown-codes.bin')), false, 'nothing left behind')
})

test('desktop0: an account that leaves this device takes its shown code along; one whose first connection was stopped keeps it', async () => {
  const { vault } = newVault()
  await shownOf(vault).keepShown({ uid: 'u-one', code: 'CODE-1', userId: 'aaaa2345' })
  await (vault.remove as (uid: string, keep?: boolean) => Promise<void>).call(vault, 'u-one', true)
  assert.equal((await shownOf(vault).shownCodes()).length, 1)
  await vault.remove('u-one')
  assert.deepEqual(await shownOf(vault).shownCodes(), [])
})

const opened: BackupCodeRotations[] = []
after(() => { for (const rotations of opened) rotations.close() })
test('desktop0: a changed code is kept before the server is asked, and one the server refused is not', async () => {
  const { vault } = newVault(), codes = shownOf(vault)
  let answer: () => void = () => {}, before: Shown[] = [], counter = 0
  const store = {
    read: (uid: string) => vault.pendingRotation(uid), save: (uid: string, rotation: Parameters<CredentialVault['savePendingRotation']>[1]) => vault.savePendingRotation(uid, rotation), clear: (uid: string) => vault.clearPendingRotation(uid),
    kept: (uid: string) => vault.backupCode(uid), keep: (uid: string, code: string) => vault.saveBackupCode(uid, code), refuse: (uid: string, code: string, mark: Parameters<CredentialVault['refuseBackupCode']>[2]) => vault.refuseBackupCode(uid, code, mark), refused: (uid: string) => vault.backupCodeRefused(uid),
    show: (uid: string, shown: Omit<Shown, 'uid'>) => codes.keepShown({ uid, ...shown }), unshow: (uid: string, code: string) => codes.dropShown(entry => entry.uid === uid && entry.code === code)
  }
  const rotations = new BackupCodeRotations(store, () => async () => { before = await codes.shownCodes(); answer() }, () => `NEW-${++counter}`)
  opened.push(rotations)
  assert.deepEqual(await rotations.change('u1', 'OLD'), { backupCode: 'NEW-1', confirmed: true })
  assert.deepEqual(before.map(entry => entry.code), ['NEW-1'], 'a quit while the server answers does not take it')
  assert.deepEqual((await codes.shownCodes()).map(entry => entry.code), ['NEW-1'])
  await codes.dropShown(() => true)
  answer = () => { throw new MorseCallableFailure('answered', 'PERMISSION_DENIED') }
  await assert.rejects(rotations.change('u1', 'WRONG'))
  assert.deepEqual(await codes.shownCodes(), [], 'the server kept the old code')
})

test('desktop0: the box opens again after a lock, another account or a start; only its button lets the code go', () => {
  const boxes = read('renderer/src/boxes/shown-codes.tsx'), main = read('renderer/src/main.tsx'), index = read('main/index.ts')
  assert.match(boxes, /close=\{\(\) => \{ closed\.add\(code\); void window\.morse\.confirmBackupCode\(code\)/)
  assert.match(boxes, /dismissible: false, afterUnlock: true, onClose: \(\) => \{ open\.delete\(code\) \}/)
  assert.match(main, /if \(ready && !locked\) void showWaitingCodes\(\) \}, \[ready, account, locked\]\)/)
  assert.ok(main.indexOf('controller.resetAccount()') < main.indexOf('showWaitingCodes() }'), 'after the layers of the account before are gone')
  assert.match(index, /handle\('shown-backup-codes', async \(\): Promise<ShownBackupCode\[\]> => \{\n\s+if \(screenLocked\) throw/)
  assert.match(index, /await authentication\.signOutAll\(\)\n[^\n]*\n\s+await credentialVault\.dropShown\(\(\) => true\)/, 'signing out on the lock screen shows no code')
  for (const file of ['renderer/src/auth/intro.tsx', 'renderer/src/settings/security-boxes.tsx']) assert.doesNotMatch(read(file), /<BackupCodeBox/, `${file} shows a code only through the kept way`)
  assert.match(read('main/auth/controller.ts'), /keepShown\(\{ uid: account\.uid, code: backupCode, userId \}\)/)
})

test('desktop4: every sign-out says what opens the account again, and the lock screen says it is every account', () => {
  assert.match(read('renderer/src/auth/intro.tsx'), /서버에 있는 대화는 남아요[\s\S]{0,260}signInAgainNote\(\)/)
  for (const file of ['renderer/src/settings/settings-box.tsx', 'renderer/src/window/lock-screen.tsx']) assert.match(read(file), /\\n\\n다시 로그인하려면/, file)
  assert.match(read('renderer/src/settings/settings-box.tsx'), /other: \{ label: tr\('복구 코드 바꾸기'\), run: \(\) => \{ void changeBackupCode\(accountUid\) \} \}/)
  assert.match(read('renderer/src/window/lock-screen.tsx'), /tr\('이 컴퓨터에 저장된 모든 계정에서 로그아웃하고/)
})

// desktop5: the controller over a vault that cannot write.
const uid = 'u1', sessionId = 'session-0001', authTime = 1700000000, projectId = 'talky-a38c3', appId = '1:123713400904:web:test'
const base64 = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')
const idToken = () => `${base64({ alg: 'none' })}.${base64({ sub: uid, aud: projectId, iss: `https://securetoken.google.com/${projectId}`, morseAuthTime: authTime, exp: Math.floor(Date.now() / 1000) + 3600 })}.sig`
const configuration: DesktopAuthConfiguration = { apiKey: 'key', appId, projectId, projectNumber: '123713400904', platform: process.platform === 'win32' ? 'Windows' : 'macOS',
  proof: { getProof: async () => ({ token: 'proof', appId, expiresAt: Date.now() + 3600000 }) } }
class FakeSocket extends EventEmitter {
  connected = false
  io = { engine: { transport: { name: 'websocket', writable: true }, once: () => {} } }
  connect(): this { return this }
  disconnect(): this { return this }
}
function rig(rotates: boolean) {
  const saves: string[] = [], control = { full: true, tries: 0, renewed: 1 }, closed: string[] = []
  let held: SavedCredential = { version: 1, profile: { uid, userId: 'minji', displayName: '민지' }, sessionId, refreshToken: 'r1', authTime }
  const vault = { location: mkdtempSync(join(tmpdir(), 'morse-587-')), ready: async () => {}, read: async () => structuredClone(held),
    save: async (record: SavedCredential) => { control.tries++; if (control.full) throw new AuthenticationFailure('storage'); held = structuredClone(record); saves.push(record.refreshToken) },
    remove: async () => {}, flush: async () => {} } as unknown as CredentialVault
  globalThis.fetch = (async (url: string) => {
    if (String(url).startsWith('https://securetoken.googleapis.com/')) return new Response(JSON.stringify({ id_token: idToken(), refresh_token: rotates ? `r${++control.renewed}` : 'r1',
      expires_in: '3600', user_id: uid, project_id: '123713400904', token_type: 'Bearer' }), { status: 200 })
    if (String(url).endsWith('/startMorseDeviceSession')) return new Response(JSON.stringify({ result: { sessionId } }), { status: 200 })
    throw new TypeError('fetch failed')
  }) as typeof fetch
  const hooks: AuthenticatedAccountHooks = { activated: () => {}, connection: () => {}, closed: id => { closed.push(id) }, notificationHint: () => {}, reactionUpdated: () => {} }
  const seams: AuthenticationSeams = { openSocket: (() => new FakeSocket()) as unknown as AuthenticationSeams['openSocket'], watchSignIn: () => {} }
  return { controller: new AuthenticationController(configuration, vault, '0.241.99', () => {}, hooks, uid, null, seams), saves, control, closed }
}
const settle = async () => { for (let turn = 0; turn < 20; turn++) await new Promise(resolve => setImmediate(resolve)) }

test('desktop5: with a full disk the account opens and stays open on its renewed token, and it is written once there is room', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { controller, saves, control, closed } = rig(true)
  await controller.restore()
  assert.equal(controller.connected, true, 'a restore goes on with the token in memory')
  const inner = controller as unknown as { owner: { tokens: { refreshToken: string }; record: SavedCredential }; idToken(owner: unknown, force: boolean): Promise<string> }
  await inner.idToken(inner.owner, true)
  assert.equal(controller.connected, true, 'the hourly renewal does not close the account')
  assert.deepEqual([inner.owner.tokens.refreshToken, inner.owner.record.refreshToken, closed.length], ['r3', 'r3', 0])
  t.mock.timers.tick(5000); await settle()
  assert.deepEqual(saves, [])
  control.full = false
  t.mock.timers.tick(20000); await settle()
  assert.deepEqual(saves, ['r3'], 'the latest one, once')
  t.mock.timers.reset()
  await controller.close()
})

test('desktop5: a token that came back unchanged is not written, and a store that refused is asked again a few times', async () => {
  const { controller, control } = rig(false)
  await controller.restore()
  assert.equal(controller.connected, true)
  const inner = controller as unknown as { owner: unknown; idToken(owner: unknown, force: boolean): Promise<string> }, before = control.tries
  await inner.idToken(inner.owner, true)
  assert.equal(control.tries, before, 'the hourly renewal writes nothing')
  await controller.close()
  assert.equal(restoreRetryKind('storage'), 'proof', 'four tries, then the reachability or a wake starts them over')
})
