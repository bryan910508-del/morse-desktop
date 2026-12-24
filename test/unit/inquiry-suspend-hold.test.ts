import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, test } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import { SendSuspension } from '../../src/main/messaging/send-suspension'
import { suspendedNotice } from '../../src/main/messaging/text-identity'
import { InquirySends } from '../../src/main/accounts/inquiry-sends'
import { executeInquirySend, type InquirySendCommand } from '../../src/main/storage/inquiry-send-table'
import { callableAnswer, callableWaitMs, MorseCallableFailure } from '../../src/main/network/morse-callable'
import { FloodWaited, NotEmitted, ProtocolFailure, ServerRejection } from '../../src/main/network/contracts'
import { sendWithFallback, type SocketPath } from '../../src/main/messaging/send-fallback'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'
import type { SendWire } from '../../src/shared/model'

// Review 11-23 10:3x (post-launch-list O4 · O3, reports/desktop/2026-11-22-suspended-queue.md §4):
// O4 — the inquiry room's queue, refused while the account is suspended (sendMorseInquiryMessage permission-denied
//   «Sending suspended.» with no reason, morse-release-authority.js:241 · :280 @8dffa83c), no longer fails the message:
//   as the chat queue does since 184eb7c (Android MessagingController.kt:5629-5635 · :5738-5745 @52a09b15), the message
//   stays where it is and the whole inquiry queue waits for users/{uid}.suspendedUntil and a second more.
// O3 — the callable's FLOOD_WAIT (server plan ≈1-05 §7-1: resource-exhausted «Sending too fast.» {reason FLOOD_WAIT,
//   retryAfterSec 1–60}, nothing stored) is waited out for the time it names, as tdesktop delays that one request for
//   FLOOD_WAIT_X (mtproto/mtp_instance.cpp:1616-1634 @42f8a36d4). No time, or an odd one, keeps today's backoff.

const uid = 'sub1', userPath = `${documents}/users/${uid}`
const userDoc = (fields: FirestoreDocument['fields']): FirestoreDocument => ({ name: userPath, fields } as FirestoreDocument)
const at = (ms: number) => ({ timestampValue: { seconds: String(Math.floor(ms / 1000)), nanos: (ms % 1000) * 1e6 } })
const tooFast = (retryAfterSec?: number) => ({ error: { status: 'RESOURCE_EXHAUSTED', message: 'Sending too fast.',
  details: { reason: 'FLOOD_WAIT', ...(retryAfterSec === undefined ? {} : { retryAfterSec }) } } })
const thrown = (body: unknown): unknown => { try { callableAnswer(false, JSON.stringify(body)); return null } catch (error) { return error } }
const wait = (milliseconds: number) => new Promise(resolve => setTimeout(resolve, milliseconds))

test('O3: the callable\'s FLOOD_WAIT names the wait; none, an odd one or another answer names none', () => {
  assert.equal(callableWaitMs(thrown(tooFast(7))), 7000)
  assert.equal(callableWaitMs(thrown(tooFast(1))), 1000)
  assert.equal(callableWaitMs(thrown(tooFast(60))), 60000)
  assert.equal(callableWaitMs(thrown(tooFast())), 0, 'no retryAfterSec')
  assert.equal(callableWaitMs(thrown(tooFast(0))), 0)
  assert.equal(callableWaitMs(thrown(tooFast(-3))), 0)
  assert.equal(callableWaitMs(thrown(tooFast(61))), 0, 'longer than the server\'s minute window: odd')
  assert.equal(callableWaitMs(thrown({ error: { status: 'RESOURCE_EXHAUSTED', details: { retryAfterSec: 5 } } })), 0, 'not named FLOOD_WAIT')
  assert.equal(callableWaitMs(thrown({ error: { status: 'PERMISSION_DENIED', details: { reason: 'FLOOD_WAIT', retryAfterSec: 5 } } })), 0)
  assert.equal(callableWaitMs(new MorseCallableFailure('unknown', 'RESOURCE_EXHAUSTED', 'FLOOD_WAIT', '', 5)), 0, 'an answer that may have half-run')
  assert.equal(callableWaitMs(new Error('x')), 0)
})

const wire = (id: string): SendWire => ({ id, chatId: 'c1', senderId: 'me', type: 'text', text: id, isSilent: false, isEncrypted: false, protocolVersion: 3 }) as never
const notReady: SocketPath = { whenSendable: async () => false, send: async () => { throw new Error('not asked') }, markRead: async () => { throw new Error('not asked') } }
const online = { online: true, onlineSince: 0, whenOnline: async () => {} }
const viaCallable = (body: unknown) => sendWithFallback(wire('m-o3'), new AbortController().signal, notReady, async () => callableAnswer(false, JSON.stringify(body)), undefined, online)
  .then(() => 'answered', (error: unknown) => error)

test('O3: a chat copy told to wait by the callable carries the wait; it is still «not confirmed», never a refusal', async () => {
  const told = await viaCallable(tooFast(7))
  assert.ok(told instanceof FloodWaited)
  assert.equal(told.waitMs, 7000)
  assert.ok(told instanceof ProtocolFailure, 'whatever reads a ProtocolFailure (reads, the (f) test) reads it as before')
  assert.ok(!(told instanceof ServerRejection) && !(told instanceof NotEmitted))
  for (const body of [tooFast(), tooFast(61)]) {
    const plain = await viaCallable(body)
    assert.ok(plain instanceof ProtocolFailure && !(plain instanceof FloodWaited), 'no usable time: today\'s unconfirmed path')
  }
})

const outbox = readFileSync('src/main/messaging/outbox.ts', 'utf8')
const drain = outbox.slice(outbox.indexOf('private async drain('), outbox.indexOf('private startUpload('))

test('O3: the outbox puts a copy told to wait back in the queue for that time, under its id, without a look-up', () => {
  const branch = drain.indexOf('error instanceof FloodWaited'), definite = drain.indexOf('sendRefusalFinal(error.reason)')
  const rest = drain.indexOf('} else {\n          this.backoff(intent.id)')
  assert.ok(definite > 0 && branch > definite && branch < rest, 'after the refusals, before the unconfirmed rest')
  const step = drain.slice(branch, rest)
  assert.match(step, /kind: 'release-unemitted', id: intent\.id/, 'the server stored nothing: back to queued (as SUSPENDED)')
  assert.match(step, /this\.retryAt\.set\(intent\.id, \{ at: Date\.now\(\) \+ error\.waitMs, attempts: this\.retryAt\.get\(intent\.id\)\?\.attempts \?\? 0 \}\)/,
    'the named wait, not counted as a failed try (tdesktop sendAt)')
  assert.doesNotMatch(step, /state: 'uncertain'|state: 'failed'|this\.backoff\(|return\s*\n/, 'the other rooms go on meanwhile')
  assert.match(outbox, /import \{[^}]*FloodWaited[^}]*\} from '\.\.\/network\/contracts'/)
})

// The inquiry queue on a real table.
const opened: InquirySends[] = []
after(async () => { for (const sends of opened) await sends.close() })
function inquiries(send: (payload: Record<string, unknown>) => Promise<unknown>, suspension: SendSuspension | null = null): InquirySends {
  const db = new Database(':memory:')
  db.exec(`CREATE TABLE inquiry_sends (sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, inquiry_id TEXT NOT NULL, digest TEXT NOT NULL,
    payload TEXT NOT NULL, media BLOB, media_url TEXT, state TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);`)
  const auth = { signal: new AbortController().signal, authorize: async () => ({ idToken: 'id', appCheckToken: 'check', expiresAt: Date.now() + 60000 }) }
  const sends = new InquirySends(uid, auth, () => {}, async <T>(command: InquirySendCommand) => executeInquirySend(db, command) as T, () => {}, {
    send: async payload => send(payload), upload: async () => 'https://storage/x' })
  sends.suspension = suspension
  opened.push(sends)
  return sends
}
const text = (id: string, inquiryId: string) => ({ id, inquiryId, message: { senderType: 'subscriber', type: 'text', text: id }, preview: { kind: 'text' as const, text: id } })

test('O4: refused while suspended, an inquiry message waits — and every room with it — until the end and a second, then goes under its id', async () => {
  const start = Date.now()
  const suspension = new SendSuspension(async () => userDoc({ suspendedUntil: at(start + 200) }), () => Date.now())
  const sent: unknown[] = []
  const sends = inquiries(async payload => {
    sent.push(payload.clientMessageId)
    if (sent.length === 1) throw new MorseCallableFailure('answered', 'PERMISSION_DENIED')
    return { ok: true }
  }, suspension)
  await sends.load()
  const a = 'A0000000-0000-4000-8000-000000000001', b = 'B0000000-0000-4000-8000-000000000002'
  await sends.enqueue(text(a, 'ch1_sub1'))
  await wait(60)
  await sends.enqueue(text(b, 'ch2_sub1'))
  await wait(500)
  assert.deepEqual(sent, [a], 'nothing else goes while it waits, from any room')
  assert.deepEqual(sends.items().map(item => [item.state, item.reason]), [['sending', suspendedNotice()], ['sending', suspendedNotice()]], 'not failed; it says why')
  await wait(start + 200 + 1000 + 400 - Date.now())
  assert.deepEqual(sent, [a, a, b], 'after the end and a second: the same id again, then the next room')
  assert.deepEqual(sends.items().map(item => item.state), ['sent', 'sent'])
})

test('O4: the same status with no suspension, or one naming its reason, still fails with its notice', async () => {
  for (const [suspension, error] of [
    [new SendSuspension(async () => userDoc({}), () => Date.now()), new MorseCallableFailure('answered', 'PERMISSION_DENIED')],
    [new SendSuspension(async () => userDoc({ suspendedUntil: at(Date.now() + 300_000) }), () => Date.now()), new MorseCallableFailure('answered', 'PERMISSION_DENIED', 'ACCOUNT_RESTRICTED')]
  ] as const) {
    const sends = inquiries(async () => { throw error }, suspension)
    await sends.load()
    await sends.enqueue(text('C0000000-0000-4000-8000-000000000003', 'ch1_sub1'))
    await wait(40)
    const [item] = sends.items()
    assert.equal(item?.state, 'failed')
    assert.notEqual(item?.reason, suspendedNotice())
  }
})

test('O3: an inquiry message told to wait by the callable waits the time it names, not the backoff', async () => {
  const sent: unknown[] = []
  const sends = inquiries(async payload => {
    sent.push(payload.clientMessageId)
    if (sent.length === 1) callableAnswer(false, JSON.stringify(tooFast(2)))
    return { ok: true }
  })
  await sends.load()
  const id = 'D0000000-0000-4000-8000-000000000004'
  await sends.enqueue(text(id, 'ch1_sub1'))
  await wait(1400)
  assert.deepEqual(sent, [id], 'the backoff would have sent it again after one second')
  assert.deepEqual(sends.items().map(item => item.state), ['sending'])
  await wait(1000)
  assert.deepEqual(sent, [id, id], 'after the two seconds it named, the same id')
  assert.deepEqual(sends.items().map(item => item.state), ['sent'])
})

// Review 11-23 11:24 (server claude/server-suspended-reason, sent after the app versions spread): the server will name
// the suspension — details.reason 'SUSPENDED' (review 12:2x: upper case, as the socket's SUSPENDED and the function's
// READ_ONLY_CHAT · ACCOUNT_BANNED). Both queues take it as the suspension: named, or (as today) unnamed
// permission-denied while the account's own document holds it; the chat queue's SUSPENDED answer stays as it is.
test('a refusal named SUSPENDED holds the inquiry queue even when the account\'s document says nothing', async () => {
  const suspension = new SendSuspension(async () => userDoc({}), () => Date.now())
  const sent: unknown[] = []
  const sends = inquiries(async payload => {
    sent.push(payload.clientMessageId)
    if (sent.length === 1) throw new MorseCallableFailure('answered', 'PERMISSION_DENIED', 'SUSPENDED')
    return { ok: true }
  }, suspension)
  await sends.load()
  const id = 'E0000000-0000-4000-8000-000000000005'
  await sends.enqueue(text(id, 'ch1_sub1'))
  await wait(300)
  assert.deepEqual(sends.items().map(item => [item.state, item.reason]), [['sending', suspendedNotice()]], 'named: not failed, it says why')
  await wait(2000)
  assert.deepEqual(sent, [id, id], 'tgnet\'s 2 s when no end is known, then the same id')
  assert.deepEqual(sends.items().map(item => item.state), ['sent'])
})

test('named SUSPENDED needs no reader of the end; another named reason stays a refusal', async () => {
  const named = inquiries(async () => { throw new MorseCallableFailure('answered', 'PERMISSION_DENIED', 'SUSPENDED') }, null)
  await named.load()
  await named.enqueue(text('F0000000-0000-4000-8000-000000000006', 'ch1_sub1'))
  await wait(40)
  assert.deepEqual(named.items().map(item => [item.state, item.reason]), [['sending', suspendedNotice()]])
  const other = inquiries(async () => { throw new MorseCallableFailure('answered', 'PERMISSION_DENIED', 'membership-required') }, null)
  await other.load()
  await other.enqueue(text('F0000000-0000-4000-8000-000000000007', 'ch1_sub1'))
  await wait(40)
  assert.equal(other.items()[0]?.state, 'failed')
})

test('a chat copy the callable refuses as SUSPENDED is the queue\'s SUSPENDED — the whole queue waits; others as before', async () => {
  const refused = (reason: string) => sendWithFallback(wire('m-s'), new AbortController().signal, notReady,
    async () => callableAnswer(false, JSON.stringify({ error: { status: 'PERMISSION_DENIED', message: 'Sending suspended.', details: { reason } } })), undefined, online)
    .then(() => 'answered', (error: unknown) => error)
  const named = await refused('SUSPENDED')
  assert.ok(named instanceof ServerRejection)
  assert.equal(named.reason, 'SUSPENDED', 'the outbox\'s suspension branch (send-suspension.test.ts)')
  const lower = await refused('suspended')
  assert.ok(lower instanceof ProtocolFailure && !(lower instanceof ServerRejection), 'the server names it in upper case only')
  const other = await refused('membership-required')
  assert.ok(other instanceof ProtocolFailure && !(other instanceof ServerRejection), 'unchanged')
})
