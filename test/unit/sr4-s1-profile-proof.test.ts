import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as controller from '../../src/main/auth/controller'
import { AuthenticationFailure, ProofWaiting } from '../../src/main/auth/contracts'
import { FirestoreReader, type ReadCredentials } from '../../src/main/network/firestore-rpc'
import { documents, ReadFailure } from '../../src/main/network/firestore-values'

// Self-review 4 S1 (reports/desktop/2026-11-14-self-review-4.md, review 09:3x): B612 · M3 made a read's failed app check
// the network (ReadFailure 'network', reason 'auth') — right for the history, which waits for the network. The sign-in's
// and the restore's profile read (AuthController.morseProfile) went through the same reader and turned it into
// AuthenticationFailure('network'): the security check's notice and «지금 다시 시도» (controller.ts securityCheck,
// retrySecurityCheck) and the restore's proof retries (restore-retry.ts) were gone, and a place where reCAPTCHA is blocked
// showed only «network». Now the read keeps what failed at its token step (ReadFailure.origin), and the profile read
// answers with that.
const failing = (error: unknown): ReadCredentials => ({ signal: new AbortController().signal, authorize: async () => { throw error } })
const reader = (error: unknown): FirestoreReader => {
  const result = new FirestoreReader(failing(error))
  ;(result as unknown as { client: unknown }).client = {
    runQuery: () => { throw new Error('reached the server') }, getDocument: () => { throw new Error('reached the server') },
    close: () => {}, getChannel: () => ({ getConnectivityState: () => 2 })
  }
  return result
}
const profileReadFailure = (controller as unknown as { profileReadFailure?: (error: unknown) => AuthenticationFailure }).profileReadFailure

test('the profile read answers with what failed at the token step; the history still reads it as the network', async () => {
  assert.equal(typeof profileReadFailure, 'function', 'one rule turns the profile read failure into the sign-in failure')
  for (const error of [new AuthenticationFailure('app-proof'), new ProofWaiting(5000, false), new AuthenticationFailure('network')]) {
    const failure = await reader(error).getDocument(`${documents}/users/me`, new AbortController().signal).then(() => null, (reason: unknown) => reason)
    assert.ok(failure instanceof ReadFailure && failure.code === 'network' && failure.reason === 'auth', 'the history waits for the network (B612)')
    assert.equal((failure as ReadFailure & { origin?: unknown }).origin, error, 'what failed is kept')
    assert.equal(profileReadFailure!(failure), error, `the sign-in sees ${error.code}`)
  }
  // Not at the token step: as before.
  assert.equal(profileReadFailure!(new ReadFailure('network', 'UNAVAILABLE')).code, 'network')
  assert.equal(profileReadFailure!(new ReadFailure('data')).code, 'protocol')
  const revoked = new AuthenticationFailure('revoked')
  assert.equal(profileReadFailure!(revoked), revoked)
})

test('morseProfile goes by that rule', () => {
  const source = readFileSync('src/main/auth/controller.ts', 'utf8')
  const profile = source.slice(source.indexOf('  private async morseProfile('), source.indexOf('  private async morseProfile(') + 1200)
  assert.match(profile, /throw profileReadFailure\(error\)/)
})
