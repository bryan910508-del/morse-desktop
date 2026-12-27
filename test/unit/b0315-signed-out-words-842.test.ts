import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { AuthenticationController, type AuthenticatedAccountHooks, type AuthenticationSeams } from '../../src/main/auth/controller'
import { AuthenticationFailure, signInGone, signInGoneText, tokenFailureEffect, type DesktopAuthConfiguration, type SavedCredential } from '../../src/main/auth/contracts'
import type { CredentialVault } from '../../src/main/auth/credential-vault'
import { endingOutcome } from '../../src/main/auth/session-enders'
import { HostedWebAppProof } from '../../src/main/auth/web-app-proof'

// #842: how an account's sign-in ended is said by what happened: over on the server (and what went with it on this
// computer), the account itself deleted, a sign-in this computer could not take off, a connection the server refused.
const hostPlatform = process.platform === 'win32' ? 'Windows' as const : 'macOS' as const
const uid = 'u1', sessionId = 'session-0001', authTime = 1700000000, projectId = 'talky-a38c3', appId = '1:123713400904:web:test'
const base64 = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')
const idToken = () => `${base64({ alg: 'none' })}.${base64({ sub: uid, aud: projectId, iss: `https://securetoken.google.com/${projectId}`, morseAuthTime: authTime,
  exp: Math.floor(Date.now() / 1000) + 3600 })}.sig`
const appCheckToken = () => ['h', base64({ sub: appId, iss: 'https://firebaseappcheck.googleapis.com/123713400904', aud: ['projects/123713400904'],
  exp: Math.floor(Date.now() / 1000) + 3600 }), 's'].join('.')
class QuietSocket extends EventEmitter {
  connected = false
  io = { engine: { transport: { name: 'websocket', writable: true }, once: () => {} } }
  connect(): this { return this }
  disconnect(): this { return this }
}
const refusal = (status: number, error: object) => () => new Response(JSON.stringify({ error }), { status })
const renewed = () => new Response(JSON.stringify({ id_token: idToken(), refresh_token: 'r2', expires_in: '3600', user_id: uid, project_id: '123713400904', token_type: 'Bearer' }), { status: 200 })

function rig(answers: { renewal?: () => Response; session?: () => Response; removeFails?: boolean } = {}) {
  const configuration: DesktopAuthConfiguration = { apiKey: 'key', appId, projectId, projectNumber: '123713400904', platform: hostPlatform,
    proof: new HostedWebAppProof('https://morse-desktop-auth.web.app', appId, 'macOS', null, async () => { throw new Error('page used') }) }
  const saved: SavedCredential = { version: 1, profile: { uid, userId: 'minji', displayName: '민지' }, sessionId, refreshToken: 'r1', authTime }
  const removed: string[] = [], forgotten: string[] = []
  const vault = { location: mkdtempSync(join(tmpdir(), 'morse-842-')), ready: async () => {}, read: async () => ({ ...saved }), save: async () => {}, flush: async () => {},
    remove: async (account: string) => { if (answers.removeFails) throw new AuthenticationFailure('storage'); removed.push(account) } } as unknown as CredentialVault
  globalThis.fetch = (async (url: string) => {
    const name = String(url).startsWith('https://securetoken') ? 'securetoken' : String(url).split('/').pop()!
    if (name === 'securetoken') return (answers.renewal ?? renewed)()
    if (name === 'startMorseDeviceSession') return answers.session?.() ?? new Response(JSON.stringify({ result: { sessionId } }), { status: 200 })
    if (name === 'getMorseDesktopAppCheckToken') return new Response(JSON.stringify({ result: { token: appCheckToken(), expireTimeMillis: Date.now() + 3600000 } }), { status: 200 })
    throw new TypeError('fetch failed')
  }) as typeof fetch
  const hooks: AuthenticatedAccountHooks = { activated: () => {}, connection: () => {}, closed: () => {}, forgetStored: account => { forgotten.push(account) }, notificationHint: () => {}, reactionUpdated: () => {} }
  const seams: AuthenticationSeams = { openSocket: (() => new QuietSocket()) as unknown as AuthenticationSeams['openSocket'], watchSignIn: () => {} }
  const controller = new AuthenticationController(configuration, vault, '0.241.7', () => {}, hooks, uid, null, seams)
  return { controller, removed, forgotten }
}

test('a saved sign-in the server ended says what went with it, and it does go', async () => {
  const revoked = rig({ session: refusal(401, { status: 'UNAUTHENTICATED', message: 'session-revoked', details: { reason: 'session-revoked' } }) })
  await revoked.controller.restore()
  assert.equal(revoked.controller.snapshot.phase, 'error')
  assert.match(revoked.controller.snapshot.message, /^이 기기의 로그인이 해제되었습니다\. 이 컴퓨터에 있던 초안과 보내지 못한 메시지는 지워졌고/)
  assert.deepEqual([revoked.removed, revoked.forgotten], [[uid], [uid]], 'the credential and what was kept for the account')
  await revoked.controller.close()

  const expired = rig({ renewal: refusal(400, { message: 'TOKEN_EXPIRED' }) })
  await expired.controller.restore()
  assert.match(expired.controller.snapshot.message, /^로그인 정보가 만료되었습니다\. 이 컴퓨터에 있던 초안과 보내지 못한 메시지는 지워졌고/)
  assert.doesNotMatch(expired.controller.snapshot.message, /복구 코드/, 'QR, Apple and Google sign in too')
  assert.deepEqual([expired.removed, expired.forgotten], [[uid], [uid]])
  await expired.controller.close()
})

test('a deleted account is not sent back to its recovery code', async () => {
  const { controller, removed, forgotten } = rig({ renewal: refusal(400, { message: 'USER_NOT_FOUND' }) })
  await controller.restore()
  assert.equal(controller.snapshot.message, '이 계정은 삭제되어 더 이상 쓸 수 없어요.')
  assert.deepEqual([removed, forgotten], [[uid], [uid]], 'it ends as any sign-in the server says is gone')
  assert.equal(tokenFailureEffect('account-gone'), 'sign-out')
  assert.equal(endingOutcome(new AuthenticationFailure('account-gone')), 'ended', 'nothing left to end on the server')
  await controller.close()
})

test('a connection that failed or was refused clears nothing, and does not blame this version', async () => {
  const refused = rig({ session: refusal(403, { status: 'PERMISSION_DENIED', message: 'forbidden' }) })
  await refused.controller.restore()
  assert.equal(refused.controller.snapshot.message, '서버가 이 연결을 받지 않았어요. 잠시 후 다시 시도해 주세요.')
  assert.deepEqual([refused.removed, refused.forgotten], [[], []])
  await refused.controller.close()

  const offline = rig({ renewal: () => { throw new TypeError('fetch failed') } })
  await offline.controller.restore()
  assert.deepEqual([offline.removed, offline.forgotten], [[], []], 'a cut connection keeps the drafts and the queue')
  await offline.controller.close()
})

test('a sign-in this computer could not take off says so, and says to sign out again', async () => {
  const out = rig({ removeFails: true })
  await out.controller.restore()
  assert.equal(out.controller.connected, true)
  await out.controller.signOut()
  assert.equal(out.controller.snapshot.message, '이 컴퓨터에 저장된 로그인 정보를 지우지 못했어요. 다시 로그아웃해 주세요.')
  await out.controller.close()

  const ended = rig({ removeFails: true, renewal: refusal(400, { message: 'TOKEN_EXPIRED' }) })
  await ended.controller.restore()
  assert.equal(ended.controller.snapshot.message, '이 컴퓨터에 저장된 로그인 정보를 지우지 못했어요. 다시 로그아웃해 주세요.')
  assert.deepEqual(ended.forgotten, [], 'its drafts stay as long as the sign-in does')
  await ended.controller.close()
})

test('only the server\'s own word ends a sign-in', () => {
  assert.deepEqual((['revoked', 'invalid-credential', 'account-gone', 'not-accepted', 'other-account', 'unavailable', 'network', 'banned', 'storage', 'app-proof', 'cancelled'] as const)
    .filter(signInGone), ['revoked', 'invalid-credential', 'account-gone'])
  assert.doesNotMatch(new AuthenticationFailure('revoked').message, /지워졌고/, 'a sign-in that ends while it is being made had nothing here to lose')
  assert.match(signInGoneText('revoked'), /지워졌고/)
})
