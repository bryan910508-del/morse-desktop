import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { nextIntent } from '../../src/main/messaging/outbox'
import { FloodWaited, ProtocolFailure } from '../../src/main/network/contracts'
import { sendWithFallback } from '../../src/main/messaging/send-fallback'
import { ack, bucket, fakeClock, flood, message, online, rig, row, runQueue } from './send-queue-rig'

// Review 11-23 10:3x (reports/desktop/2026-11-22-plan-send-priority.md, post-launch «손으로 쓴 글 먼저»): a FLOOD_WAIT no
// longer holds the send inside the socket (socket-transport.ts ask), where every room's every message stood behind it.
// tdesktop delays only that request — `sendAt = now + secs·1000 + 10` into _delayedRequests (mtproto/mtp_instance.cpp:
// 1625-1634 @42f8a36d4) — and keeps each room's order by chaining its sends (afterRequest(history->sendRequestId),
// data/data_histories.cpp:1173-1193). Here: (1) the send hands the wait back (FloodWaited); (2) the queue puts the row
// back as not sent with its time (retryAt), and sends nothing new before the bucket's next slot (floodUntil — one
// bucket per account, so any send meanwhile is told to wait too); (3) of the rows due, one that is not a forward's copy
// goes first. A room's order (holdsBack), a forward's own order (earlierForward) and the same id again stay as they are.

test('(1) told to wait, the send hands the wait back at once — one ask, nothing waited inside, not a refusal', async t => {
  // Review 12-06 20:4x ②: by a fake clock, as :48 goes since 6b7be0a5 — a real `Date.now() - started < 30` took 65 ms
  // under the full suite's load on 12-06 (-114, run a). Here no timer runs unless the test moves the clock, and it never
  // does: a send that waited inside (socket-transport.ts ask, the timer of `wait`) would still be pending after the turns
  // below, however busy the machine is.
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { transport, emits } = rig((wire, emits) => emits.length ? ack(wire) : flood(40))
  const pending = Symbol('pending')
  let outcome: unknown = pending
  void transport.send(message('m1'), new AbortController().signal).then(() => { outcome = 'answered' }, (error: unknown) => { outcome = error })
  for (let turn = 0; turn < 50 && outcome === pending; turn++) await new Promise(resolve => setImmediate(resolve))
  assert.notEqual(outcome, pending, 'it did not wait')
  assert.ok(outcome instanceof FloodWaited)
  assert.equal(outcome.waitMs, 50, '40 ms and tdesktop\'s 10 more (floodWaitDelay)')
  assert.equal(emits.length, 1)
})

test('(1) a wait from the socket is no failure of the socket: it does not go by the callable', async () => {
  const { path } = rig((wire, emits) => emits.length ? ack(wire) : flood(40))
  const asked: string[] = []
  const outcome = await sendWithFallback(message('m2'), new AbortController().signal, path, async name => { asked.push(name); return {} }, undefined, online)
    .then(() => 'answered', (error: unknown) => error)
  assert.ok(outcome instanceof FloodWaited && outcome.waitMs === 50)
  assert.deepEqual(asked, [])
})

test('(3) of the rows due, a written one goes before a forward\'s copies; a room\'s own order stays', () => {
  const copyA = row(message('a1', 'c1'), 1, 'f1'), copyB = row(message('b1', 'c2'), 2, 'f1')
  const typed = row(message('t1', 'c3'), 3)
  const due = () => 0
  assert.equal(nextIntent([copyA, copyB, typed], 10, due, () => true).intent?.id, 't1', 'the written one first')
  assert.equal(nextIntent([copyA, copyB], 10, due, () => true).intent?.id, 'a1', 'among copies, the order they were written')
  const behind = row(message('t2', 'c1'), 4)
  assert.equal(nextIntent([copyA, behind], 10, due, () => true).intent?.id, 'a1', 'in the copy\'s own room the written one stays behind it')
  assert.equal(nextIntent([copyA, typed], 10, id => id === 't1' ? 50 : 0, () => true).intent?.id, 'a1', 'a written one not yet due does not go')
})

test('red → green: while a forward of 100 copies waits, a message written in another room goes at the bucket\'s next slot', async () => {
  // Review 11-27 11:5x ①: by a fake clock (send-queue-rig.ts fakeClock), so the slot the row is written in does not hang on
  // how busy the machine is — under the full suite a real 25 ms refill let 17 copies go first twice on 11-27.
  const refill = 25, clock = fakeClock()
  const { path, emits } = rig(bucket(15, refill, clock))
  const rows = Array.from({ length: 100 }, (_, index) => row(message(`copy-${String(index).padStart(3, '0')}`, `c${index % 10}`), index + 1, 'forward-1'))
  let typedAt = 0
  const accepted = await runQueue(path, rows, () => {
    if (typedAt || !emits.some(emit => emit.answer === 'flood')) return []
    typedAt = clock.now()
    return [row(message('typed', 'c10'), 101)]
  }, 30000, clock)
  const ids = accepted.accepted.map(item => item.id)
  const typed = accepted.accepted.find(item => item.id === 'typed')!
  const before = ids.slice(0, ids.indexOf('typed'))
  // Written when the 16th copy was first told to wait: the 15 the bucket held went before it, and no copy after.
  assert.deepEqual(before, rows.slice(0, 15).map(item => item.id), `${before.length} went before it (it went ${typed.at - typedAt} ms after it was written)`)
  assert.ok(typed.at - typedAt <= refill + 30, `the next slot: ${typed.at - typedAt} ms`)
  // Every copy, under its own id, its room's order and the forward's order kept, nothing by the callable.
  const copies = ids.filter(id => id !== 'typed')
  assert.deepEqual(copies, rows.map(item => item.id), 'all 100, in the order written')
  assert.equal(accepted.callable, 0)
  for (const item of rows) assert.ok(emits.filter(emit => emit.id === item.id).every(emit => emit.payload === item.wire), `${item.id}: the same message each time`)
  // One bucket: while it waits nothing new is asked, so each slot is asked about at most twice (R2).
  const floods = emits.filter(emit => emit.answer === 'flood').length
  assert.ok(floods <= 2 * 86, `told to wait ${floods} times for 86 slots`)
})

const outbox = readFileSync('src/main/messaging/outbox.ts', 'utf8')
const drain = outbox.slice(outbox.indexOf('private async drain('), outbox.indexOf('private startUpload('))

test('pins: the socket hands a send\'s wait back; the fallback passes it on; the queue holds it as retryAt and floodUntil', () => {
  const socket = readFileSync('src/main/network/socket-transport.ts', 'utf8')
  assert.match(socket, /this\.ask\(socket, generation, 'sendMessage', after \? \{ \.\.\.wire, after \} : wire, signal, tr\('전송 결과를 확인해야 합니다\.'\), true\)/, 'only the send hands it back')
  assert.match(socket, /if \(handBack\) throw new FloodWaited\(unanswered, wait\)/)
  const fallback = readFileSync('src/main/messaging/send-fallback.ts', 'utf8')
  assert.match(fallback, /if \(error instanceof ServerRejection \|\| error instanceof FloodWaited \|\| signal\.aborted\) throw error/)
  const branch = drain.slice(drain.indexOf('error instanceof FloodWaited'), drain.indexOf('} else {\n            this.backoff(intent.id)'))
  assert.match(branch, /this\.floodUntil = Math\.max\(this\.floodUntil, Date\.now\(\) \+ error\.waitMs\)/)
  // Only a row whose next step is a send waits for the slot; a look-up or an upload does not.
  assert.match(drain, /const due = \(id: string\): number => Math\.max\(this\.retryAt\.get\(id\)\?\.at \?\? 0, sending\.has\(id\) \? Math\.max\(this\.floodUntil, slot\(copies\.has\(id\) \? copiesAMinute : sendsAMinute\)\) : 0\)/)
  assert.match(drain, /nextIntent\(rows, now, due,/)
  // #551 (12-22): a cancelled send being revoked wakes the queue at its own next try too.
  assert.match(drain, /const next = Math\.min\(\.\.\.candidates\.map\(row => due\(row\.id\)\), \.\.\.stall, \.\.\.revokes\)/)
  assert.ok(ProtocolFailure)
})
