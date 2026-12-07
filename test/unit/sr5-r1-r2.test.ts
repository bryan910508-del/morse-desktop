import assert from 'node:assert/strict'
import { test } from 'node:test'
import { profileReadFailure } from '../../src/main/auth/controller'
import { AuthenticationFailure } from '../../src/main/auth/contracts'
import { sleepAwareClock } from '../../src/main/network/granted-range'
import { FirestoreReader, type ReadCredentials } from '../../src/main/network/firestore-rpc'
import { documents, ReadFailure } from '../../src/main/network/firestore-values'

// Self-review 5 (reports/desktop/2026-11-14-self-review-5.md, review 15:4x).
// R1: the sign-in's profile read bounds its token step with getDocument's own 35 s; a slow app check ran past it and
// app proof saw its signal aborted and said 'cancelled' (firebase-rest.ts appProof), which profileReadFailure handed on —
// the sign-in ended «계정 연결을 취소했습니다» although no one cancelled. A cancel that reaches profileReadFailure is the
// bound running out (morseProfile throws the sign-in's own cancel before): the network.
// R2: sleepAwareClock kept a wall-clock step for good — set forward and back, the age stood still for as long as the step;
// set back and then asleep, the sleep was not seen. Now it adds, each time, the larger of what each clock moved, a wall
// clock going back counting as the monotonic one.
test('R1: a token step cut by the read\'s own bound is the network for the sign-in', async () => {
  const reader = new FirestoreReader({ signal: new AbortController().signal, authorize: async () => { throw new AuthenticationFailure('cancelled') } } as ReadCredentials)
  ;(reader as unknown as { client: unknown }).client = { runQuery: () => { throw new Error('reached') }, getDocument: () => { throw new Error('reached') }, close: () => {}, getChannel: () => ({ getConnectivityState: () => 2 }) }
  const failure = await reader.getDocument(`${documents}/users/me`, new AbortController().signal).then(() => null, (reason: unknown) => reason)
  assert.ok(failure instanceof ReadFailure && failure.code === 'cancelled' && failure.reason === 'auth')
  assert.equal(profileReadFailure(failure).code, 'network', 'not «you cancelled»')
  assert.equal(profileReadFailure(new ReadFailure('network', 'auth', new AuthenticationFailure('app-proof'))).code, 'app-proof', 'the app check\'s own failure stays (S1)')
})

test('R2: a wall-clock step is counted once, a step back falls to the monotonic clock', () => {
  // (a) set forward an hour, then put right.
  let mono = 0, wall = 1_750_000_000_000
  const forward = sleepAwareClock(() => mono, () => wall)
  mono += 1000; wall += 1000 + 3_600_000
  assert.equal(forward(), 3_601_000, 'the step forward counts once')
  mono += 1000; wall += 1000 - 3_600_000
  assert.equal(forward(), 3_602_000, 'put right: the age goes on with the monotonic clock instead of standing still')
  mono += 1000; wall += 1000
  assert.equal(forward(), 3_603_000)
  // (b) set back an hour, then asleep ten minutes.
  mono = 0; wall = 1_750_000_000_000
  const back = sleepAwareClock(() => mono, () => wall)
  wall -= 3_600_000; mono += 500
  assert.equal(back(), 500, 'a step back is not counted')
  wall += 600_000
  assert.equal(back(), 600_500, 'the sleep after it is')
})
