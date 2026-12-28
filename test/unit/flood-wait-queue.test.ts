import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import { FloodWaited, floodWaitDelay, NotEmitted, ProtocolFailure, ServerRejection } from '../../src/main/network/contracts'
import { callableAnswer, MorseCallableFailure, transientAnswers } from '../../src/main/network/morse-callable'
import { InquirySends, inquiryRetryDelay } from '../../src/main/accounts/inquiry-sends'
import { executeInquirySend, type InquirySendCommand } from '../../src/main/storage/inquiry-send-table'
import { SocketMessageTransport } from '../../src/main/network/socket-transport'
import { sendWithFallback, type SocketPath } from '../../src/main/messaging/send-fallback'
import type { SendWire } from '../../src/shared/model'
import { row as queued, runQueue } from './send-queue-rig'

// Review 11-22 21:4x (reports/desktop/2026-11-22-flood-wait-check.md; server reports/server/2026-11-22-message-flood-bulk.md
// §3 · §5 A): from 12-15 talky slows sends with FLOOD_WAIT (a bucket of 15, one more every 6 s). The released app takes
// it as «wait, then the same request again» (B309, b309-flood-wait.test.ts); these pin what the queue sees, before the
// server ever answers so: the wait it names, the same message id, the order kept, no row failed, and a forward of 100
// copies all the way through. tdesktop: MTP::Instance delays the same request secs * 1000 + 10 ms and fails nothing
// (mtproto/mtp_instance.cpp:1583-1637 @42f8a36d4).
// Review 11-23 10:3x (send-priority.test.ts): the wait left the socket for the queue — a send told to wait hands it back
// (FloodWaited) and the queue sends the same row again at its time. (a) (b)-(d) (c) (e) say so now; what they keep is
// the same: the wait named, the same id, the order, nothing failed, nothing by the callable.

type Emit = { id: string; payload: unknown; at: number }
const flood = (retryAfterMs?: unknown) => ({ ok: false, error: 'FLOOD_WAIT', reason: 'FLOOD_WAIT', ...(retryAfterMs === undefined ? {} : { retryAfterMs }) })
const ack = (wire: SendWire) => ({ ok: true, persistedByServer: true, serverOwnedMessage: true, id: wire.id, chatId: wire.chatId, senderId: wire.senderId, createdAt: 1, alreadyExisted: false })
const message = (id: string, chatId = 'c1'): SendWire => ({ id, chatId, senderId: 'me', type: 'text', text: id, isSilent: false, isEncrypted: false, protocolVersion: 3 }) as never

// A socket whose server answers each sendMessage with what `answer` says, the ack echoing the message it was given.
function rig(answer: (wire: SendWire, emits: Emit[]) => unknown) {
  const transport = new SocketMessageTransport('1.0.0', {} as never)
  const emits: Emit[] = []
  const socket = { connected: true, io: { engine: { transport: { writable: true } } },
    volatile: { timeout: () => ({ emitWithAck: async (_event: string, payload: unknown) => {
      const wire = payload as SendWire
      emits.push({ id: wire.id, payload, at: Date.now() })
      return answer(wire, emits)
    } }) } }
  Object.assign(transport as unknown as Record<string, unknown>, { socket, currentState: 'ready', credentials: { uid: 'me' } })
  const path: SocketPath = {
    whenSendable: async () => true, notSendableSince: () => null,
    send: (wire, signal) => transport.send(wire, signal),
    markRead: () => { throw new Error('not in this test') }
  }
  return { transport, emits, socket, path }
}
const online = { online: true, onlineSince: 0, whenOnline: async () => {} }

test('(a) a send told to wait hands back the wait it names; the queue sends the same message under the same id after it', async () => {
  let told = false
  const { transport, emits, path } = rig(wire => told ? ack(wire) : (told = true, flood(40)))
  const wire = message('m1')
  const outcome = await transport.send(wire, new AbortController().signal).then(() => 'answered', (error: unknown) => error)
  assert.ok(outcome instanceof FloodWaited && outcome.waitMs === 50, '40 ms and 10 more')
  assert.equal(emits.length, 1)
  told = false
  emits.length = 0
  const run = await runQueue(path, [queued(wire, 1)])
  assert.deepEqual(run.accepted.map(item => item.id), ['m1'])
  assert.equal(emits.length, 2)
  assert.ok(emits[1]!.at - emits[0]!.at >= 45, `asked again ${emits[1]!.at - emits[0]!.at} ms later, after 40 + 10 ms`)
  assert.ok(emits.every(emit => emit.payload === wire && emit.id === 'm1'), 'the same payload, the same clientMessageId')
})

test('(b) (c) (d) a forward of 100 copies through the queue\'s path: 15 at once, the rest slowed, all answered in order, none failed, none by the callable', async () => {
  // talky's bucket (§5 A), its time made short: 15 at first, one more each time it has told a send to wait.
  let tokens = 15, waits = 0
  const { emits, path } = rig(wire => {
    if (tokens > 0) { tokens--; return ack(wire) }
    tokens++; waits++
    return flood(2)
  })
  const wires = Array.from({ length: 100 }, (_, index) => message(`copy-${String(index).padStart(3, '0')}`, `c${index % 10}`))
  // The queue's choosing and its answer to a wait (outbox.ts drain, pinned in send-priority.test.ts).
  const run = await runQueue(path, wires.map((wire, index) => queued(wire, index + 1, 'forward-1')))
  assert.deepEqual(run.accepted.map(item => item.id), wires.map(wire => wire.id), '(d) every copy answered, in the order written')
  assert.equal(run.callable, 0, '(c) a FLOOD_WAIT is no failure of the socket: nothing goes by the callable')
  assert.equal(waits, 85, 'the 16th and after were each told to wait once')
  const order = emits.map(emit => emit.id)
  for (let index = 1; index < order.length; index++) assert.ok(order[index]! >= order[index - 1]!, `(b) ${order[index]} did not pass ${order[index - 1]}`)
  for (const wire of wires) {
    const own = emits.filter(emit => emit.id === wire.id)
    assert.ok(own.length >= 1 && own.length <= 2, `${wire.id}: asked ${own.length} times`)
    assert.ok(own.every(emit => emit.payload === wire), `${wire.id}: the same message each time`)
  }
})

test('(c) while it waits the row is back in the queue — neither answered nor refused — and nothing new is asked before its time', async () => {
  let told = false
  const { emits, path } = rig(wire => wire.id === 'first' && !told ? (told = true, flood(80)) : ack(wire))
  const running = runQueue(path, [queued(message('first', 'c1'), 1), queued(message('second', 'c2'), 2)])
  await new Promise(resolve => setTimeout(resolve, 30))
  assert.deepEqual(emits.map(emit => emit.id), ['first'], 'mid-wait: nothing else asked meanwhile — the bucket is the account\'s')
  const run = await running
  assert.deepEqual(run.accepted.map(item => item.id), ['first', 'second'], 'then it, and the next')
  assert.deepEqual(emits.map(emit => emit.id), ['first', 'first', 'second'])
})

test('(e) a wait that is missing or odd is a second; a huge one is a day at most; only FLOOD_WAIT waits', async () => {
  for (const odd of [undefined, 0, -5, Number.NaN, Number.POSITIVE_INFINITY, '1500', null, {}]) {
    assert.equal(floodWaitDelay(flood(odd)), 1010, `retryAfterMs ${String(odd)}`)
  }
  assert.equal(floodWaitDelay({ ok: false, reason: 'FLOOD_WAIT', retryAfterMs: 2.4 }), 13, 'a fraction rounds up')
  assert.equal(floodWaitDelay({ ok: false, error: 'FLOOD_WAIT', retryAfterMs: 1e12 }), 86_400_010)
  assert.equal(floodWaitDelay({ ok: false, error: 'SUSPENDED', retryAfterMs: 5 }), null, 'SUSPENDED is a refusal, not a wait')
  assert.equal(floodWaitDelay({ ok: true, error: 'FLOOD_WAIT', retryAfterMs: 5 }), null, 'an answer that took it is no wait')
  // The transport with no retryAfterMs at all: it hands back a second (and 10 ms), the same message asked once.
  const { transport, emits } = rig((wire, asked) => asked.length > 1 ? ack(wire) : flood())
  const wire = message('m-odd')
  const outcome = await transport.send(wire, new AbortController().signal).then(() => 'answered', (error: unknown) => error)
  assert.ok(outcome instanceof FloodWaited && outcome.waitMs === 1010)
  assert.equal(emits.length, 1)
  assert.ok(emits.every(emit => emit.payload === wire))
})

test('the queue sends one of a room at a time (#427: four rooms at once, rooms-at-once-427), waits for its answer, and gives the send no deadline of its own', () => {
  const outbox = readFileSync('src/main/messaging/outbox.ts', 'utf8')
  assert.match(outbox, /if \(this\.task\) \{ this\.rerun = true; this\.nudge\?\.\(\); return \}/, 'one drain at a time')
  assert.match(outbox, /const signal = this\.generation\.signal\s*\n\s*const task = this\.drain\(signal\)/, 'the drain\'s signal is the account generation\'s, no timer')
  assert.match(outbox, /await this\.auth\.sender\.send\(sentWire\(intent\.wire\), signal\)/, 'each row\'s send is awaited before its room\'s next')
  const controller = readFileSync('src/main/auth/controller.ts', 'utf8')
  assert.match(controller, /return sendWithFallback\(wire, AbortSignal\.any\(\[signal, controller\.signal\]\), socket, callable, pathNote\)/, 'no AbortSignal.timeout on a send: a long wait is not cut')
})

// (f) Server plan ≈1-05 (reports/server/2026-11-22-message-flood-bulk.md §7-1): the callable path is paced too —
// sendMorseMessage throws HttpsError('resource-exhausted', 'Sending too fast.', {reason: 'FLOOD_WAIT', retryAfterSec}) and
// stores nothing. The queue must not mark that copy failed: the answer is «not now» (morse-callable.ts transientAnswers),
// so the copy stays on its way and goes again under the same id. A chat copy goes through the outbox's unconfirmed
// state (looked up, then queued again); an inquiry message waits with the clock and goes again (inquiry-sends.ts).
const tooFast = (retryAfterSec = 7) => ({ error: { status: 'RESOURCE_EXHAUSTED', message: 'Sending too fast.', details: { reason: 'FLOOD_WAIT', retryAfterSec } } })

test('(f) the callable\'s FLOOD_WAIT is read as «not now», not a refusal', () => {
  const failure = (() => { try { callableAnswer(false, JSON.stringify(tooFast(7))); return null } catch (error) { return error } })()
  assert.ok(failure instanceof MorseCallableFailure)
  assert.equal(failure.delivery, 'answered')
  assert.equal(failure.status, 'RESOURCE_EXHAUSTED')
  assert.equal(failure.reason, 'FLOOD_WAIT')
  assert.equal(failure.retryAfterSec, 7)
  assert.ok(transientAnswers.has(failure.status), 'a busy answer, tried again like a lost connection (B40)')
})

test('(f) a chat copy told to wait by the callable comes back unconfirmed — not refused, not «never left» — under its own id', async () => {
  const { path } = rig(() => { throw new Error('the socket is not asked') })
  const notReady: SocketPath = { ...path, whenSendable: async () => false }
  const asked: Record<string, unknown>[] = []
  const wire = message('m-f')
  const outcome = await sendWithFallback(wire, new AbortController().signal, notReady, async (name, data) => {
    asked.push({ name, ...data })
    return callableAnswer(false, JSON.stringify(tooFast()))
  }, undefined, online).then(() => 'answered', (error: unknown) => error)
  assert.equal(asked.length, 1)
  assert.equal(asked[0]!.name, 'sendMorseMessage')
  assert.equal(asked[0]!.id, 'm-f', 'the same clientMessageId as the socket would have sent')
  assert.ok(outcome instanceof ProtocolFailure, 'unconfirmed: the outbox looks it up and sends it again')
  assert.ok(!(outcome instanceof ServerRejection), 'not a refusal that fails the row')
  assert.ok(!(outcome instanceof NotEmitted))
  // The outbox: an unconfirmed send waits (backoff, at most a minute, never failed by count), is looked up by its id,
  // and goes back to the queue under the same id when the server has none — at once, its wait being over (12-25; the account's own FLOOD_WAIT holds it still, floodUntil).
  const outbox = readFileSync('src/main/messaging/outbox.ts', 'utf8')
  assert.match(outbox, /\} else \{\s*this\.backoff\(intent\.id\)\s*await this\.store\(\{ kind: 'state', id: intent\.id, state: 'uncertain', reason: 'ack-pending' \}\)/)
  assert.match(outbox, /if \(!this\.active\(signal\) \|\| \(result !== 'missing' && result !== 'unavailable'\)\) return\s*const tried = this\.retryAt\.get\(intent\.id\)\s*if \(result === 'unavailable'\) this\.backoff\(intent\.id\); else if \(tried\) tried\.at = 0\s*await this\.store\(\{ kind: 'state', id: intent\.id, state: 'queued', reason: '' \}\)/)
  // Review 12-04 16:3x ④: the backoff's rule lives in uploadRetryAfter (a wait the server told first, else 2 s doubling to 60 s).
  assert.match(outbox, /const attempts = Math\.min\(6, [^\n]*\n\s*return \{ at: now \+ failedWait\(attempts\), attempts \}\n\}\nconst failedWait = \(attempts: number\): number => Math\.min\(60000, 2000 \* 2 \*\* \(attempts - 1\)\)\n/)
  assert.match(outbox, /private backoff\(id: string\): void \{\s*(?:this\.retryAt\.set\(id, uploadRetryAfter\(null, Date\.now\(\), this\.retryAt\.get\(id\)\)\)|const attempts = Math\.min\(6, )/)
  assert.match(outbox, /value: \{ referenceValue: `\$\{documents\}\/chats\/\$\{intent\.chatId\}\/messages\/\$\{intent\.id\}` \}/, 'looked up by its own id')
})

test('(f) an inquiry message told to wait by the callable waits with the clock and goes again under the same id', async () => {
  const db = new Database(':memory:')
  db.exec(`CREATE TABLE inquiry_sends (sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, inquiry_id TEXT NOT NULL, digest TEXT NOT NULL,
    payload TEXT NOT NULL, media BLOB, media_url TEXT, state TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);`)
  const sent: Record<string, unknown>[] = []
  const auth = { signal: new AbortController().signal, authorize: async () => ({ idToken: 'id', appCheckToken: 'check', expiresAt: Date.now() + 60000 }) }
  const sends = new InquirySends('sub1', auth, () => {}, async <T>(command: InquirySendCommand) => executeInquirySend(db, command) as T, () => {}, {
    send: async payload => { sent.push(payload); if (sent.length === 1) callableAnswer(false, JSON.stringify(tooFast(1))); return { ok: true } },
    upload: async () => 'https://storage/x'
  })
  try {
    await sends.load()
    const id = 'F1A2B3C4-0000-4000-8000-000000000001'
    await sends.enqueue({ id, inquiryId: 'ch1_sub1', message: { senderType: 'subscriber', type: 'text', text: '천천히' }, preview: { kind: 'text', text: '천천히' } })
    await new Promise(resolve => setTimeout(resolve, 40))
    assert.deepEqual(sends.items().map(item => item.state), ['sending'], 'waiting with the clock, not failed')
    await new Promise(resolve => setTimeout(resolve, inquiryRetryDelay(1) + 300))
    assert.deepEqual(sent.map(payload => payload.clientMessageId), [id, id], 'sent again under its id')
    assert.deepEqual(sends.items().map(item => item.state), ['sent'])
  } finally { await sends.close() }
})
