import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as api from '../../src/main/network/media-upload-api'
import * as outbox from '../../src/main/messaging/outbox'
import { deliveryReason } from '../../src/main/messaging/text-identity'
import type { StoredIntent } from '../../src/main/storage/delivery-protocol'
import type { UploadDescriptor } from '../../src/main/storage/upload-protocol'

// Review 12-04 16:3x ④ (server #2's pair): prepareMorseChatMedia may answer resource-exhausted. With FLOOD_WAIT and
// retryAfterSec the upload waits that long and goes again by itself, not counted as a failed try — as a send told to
// wait does (outbox.ts FloodWaited, tdesktop sendAt mtproto/mtp_instance.cpp:1625-1634); iOS and Android try again too.
// Without a reason it stops as before, saying why in words that are true, not «권한».
const uid = 'me1'
const bytes = Buffer.from('a small picture')
const upload = { id: 'up1', name: 'p.jpg', kind: 'image', size: bytes.length, chatId: 'c1', contentType: 'image/jpeg',
  path: `chat_media/c1/${uid}/up1.jpg`, sha256: createHash('sha256').update(bytes).digest('hex'), md5: createHash('md5').update(bytes).digest('base64'), session: null } as UploadDescriptor
const auth = { signal: new AbortController().signal, authorize: async () => ({ idToken: 'id', appCheckToken: 'check', expiresAt: Date.now() + 3600000 }) }
type Failure = Error & { reason: string; waitMs?: number }
type Retry = { at: number; attempts: number }
const retryAfter = (outbox as unknown as Record<string, unknown>).uploadRetryAfter as ((error: unknown, now: number, previous?: Retry) => Retry) | undefined
const row = (state: StoredIntent['state'], reason: string): StoredIntent =>
  ({ id: 'm1', sequence: 1, chatId: 'c1', text: '', createdAt: 1, state, reason, wire: { type: 'image' } } as unknown as StoredIntent)

async function prepareAnswers(status: number, error: object): Promise<{ failure: Failure; seen: string[] }> {
  const seen: string[] = [], fetchWas = globalThis.fetch
  globalThis.fetch = (async (url: string) => {
    if (String(url).includes('prepareMorseChatMedia')) { seen.push('prepare'); return new Response(JSON.stringify({ error }), { status }) }
    seen.push('storage'); return new Response('{}', { status: 500 })
  }) as typeof fetch
  try {
    await api.uploadAttachment(auth as never, uid, upload, bytes, async () => {}, () => {}, new AbortController().signal)
    throw new Error('the upload went through')
  } catch (failure) { return { failure: failure as Failure, seen } } finally { globalThis.fetch = fetchWas }
}
const flood = { status: 'RESOURCE_EXHAUSTED', message: 'wait', details: { reason: 'FLOOD_WAIT', retryAfterSec: 7 } }

test('PF-1 FLOOD_WAIT from the prepare: the upload waits the time it was told and then goes again by itself', async () => {
  const { failure, seen } = await prepareAnswers(429, flood)
  assert.deepEqual(seen, ['prepare'], 'no byte goes up')
  assert.ok(failure instanceof api.UploadFailure)
  assert.equal(failure.reason, 'upload-network', 'a wait, not a refusal')
  assert.equal(failure.waitMs, 7000)
  assert.equal(typeof retryAfter, 'function')
  assert.deepEqual(retryAfter!(failure, 1000, { at: 0, attempts: 3 }), { at: 8000, attempts: 3 }, 'not counted as a failed try')
  const waiting = row('upload-failed', failure.reason)
  assert.equal(outbox.resumableIntent(waiting), true)
  assert.equal(outbox.shownState(waiting), 'uploading', 'shown going up, with the clock')
  assert.equal(outbox.nextIntent([waiting], 8000, () => 8000, () => true).intent?.id, 'm1')
})

test('PF-2 before that time nothing goes', async () => {
  const { failure } = await prepareAnswers(429, flood)
  assert.equal(typeof retryAfter, 'function')
  const at = retryAfter!(failure, 1000).at
  const waiting = row('upload-failed', failure.reason)
  for (const now of [1000, 2000, 7999]) assert.equal(outbox.nextIntent([waiting], now, () => at, () => true).intent, null, `${now}`)
})

// #274 (review 12-20 14:1x, after this line's 12-04): busy is not a refusal — it waits with the clock and goes on by itself.
test('PF-3 resource-exhausted without a reason is «busy», not a permission refusal, and goes on by itself', async () => {
  const { failure, seen } = await prepareAnswers(429, { status: 'RESOURCE_EXHAUSTED', message: 'busy' })
  assert.deepEqual(seen, ['prepare'])
  assert.equal(failure.reason, 'upload-busy')
  assert.equal(failure.waitMs ?? 0, 0)
  const stopped = row('upload-failed', failure.reason)
  assert.equal(outbox.resumableIntent(stopped), true, 'the queue tries again')
  assert.equal(outbox.shownState(stopped), 'uploading', 'the clock')
  assert.notEqual(deliveryReason('upload-busy'), deliveryReason('upload-permission'))
  assert.match(deliveryReason('upload-busy'), /요청이 많습니다|Too many requests/)
  assert.equal(typeof retryAfter, 'function')
  assert.deepEqual(retryAfter!(failure, 1000, { at: 0, attempts: 1 }), { at: 5000, attempts: 2 }, 'any other failure backs off as before')
  const tooLong = await prepareAnswers(429, { ...flood, details: { reason: 'FLOOD_WAIT', retryAfterSec: 3600 } })
  assert.equal(tooLong.failure.reason, 'upload-busy', 'a wait longer than the callable takes (callableWaitMs) stops the same way, not as a permission refusal')
})

test('PF-4 unavailable and a real refusal keep their way (guard)', async () => {
  const unavailable = await prepareAnswers(503, { status: 'UNAVAILABLE', message: 'later' })
  assert.equal(unavailable.failure.reason, 'upload-network')
  assert.equal(unavailable.failure.waitMs ?? 0, 0)
  const refused = await prepareAnswers(403, { status: 'PERMISSION_DENIED', message: 'no' })
  assert.equal(refused.failure.reason, 'upload-permission')
})

test('PF-5 the queue sets the next try from the failure', () => {
  const source = readFileSync('src/main/messaging/outbox.ts', 'utf8')
  assert.match(source, /this\.retryAt\.set\(intent\.id, uploadRetryAfter\(error, Date\.now\(\), this\.retryAt\.get\(intent\.id\)\)\)/)
})
