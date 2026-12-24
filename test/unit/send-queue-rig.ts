// Shared by flood-wait-queue.test.ts and send-priority.test.ts (not a test file itself).
// A socket whose server is talky's send bucket (reports/server/2026-11-22-message-flood-bulk.md §5 A — 15 at first, one
// more every 6 s; here every `refillMs`), and a queue that chooses and sends as outbox.ts drain does (nextIntent, which
// keeps a forward's copies in order, a FLOOD_WAIT held as retryAt and floodUntil — pinned in send-priority.test.ts).
// One at a time, as the drain goes once told to wait (roomsAllowed, #427); four rooms at once run in rooms-at-once-427.test.ts.
import { nextIntent } from '../../src/main/messaging/outbox'
import { FloodWaited } from '../../src/main/network/contracts'
import { SocketMessageTransport } from '../../src/main/network/socket-transport'
import { sendWithFallback, type SocketPath } from '../../src/main/messaging/send-fallback'
import type { StoredIntent } from '../../src/main/storage/delivery-protocol'
import type { SendWire } from '../../src/shared/model'

export type Emit = { id: string; payload: unknown; at: number; answer: 'ok' | 'flood' }
export const ack = (wire: SendWire) => ({ ok: true, persistedByServer: true, serverOwnedMessage: true, id: wire.id, chatId: wire.chatId, senderId: wire.senderId, createdAt: 1, alreadyExisted: false })
export const flood = (retryAfterMs?: unknown) => ({ ok: false, error: 'FLOOD_WAIT', reason: 'FLOOD_WAIT', ...(retryAfterMs === undefined ? {} : { retryAfterMs }) })
export const message = (id: string, chatId = 'c1'): SendWire => ({ id, chatId, senderId: 'me', type: 'text', text: id, isSilent: false, isEncrypted: false, protocolVersion: 3 }) as never
export const online = { online: true, onlineSince: 0, whenOnline: async () => {} }
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, Math.max(0, ms)))
// The clock the bucket and the queue read. The real one by default; a test that counts what went in one slot uses a fake
// one (review 11-27 11:5x ①: send-priority :48 went by a 25 ms refill and, under the full suite's load, the bucket filled
// again before the queue saw the row written meanwhile — 17 copies before it, not 15). The fake one moves only when the
// queue waits, so a slot is a slot whatever the machine is doing.
export type Clock = { now(): number; sleep(ms: number): Promise<void> }
export const realClock: Clock = { now: () => Date.now(), sleep: ms => sleep(ms) as Promise<void> }
export function fakeClock(start = 1_000_000): Clock & { at: number } {
  const clock = { at: start, now: () => clock.at, sleep: async (ms: number) => { clock.at += Math.max(1, ms) } }
  return clock
}

// A socket whose server answers each sendMessage with what `answer` says.
export function rig(answer: (wire: SendWire, emits: Emit[]) => unknown) {
  const transport = new SocketMessageTransport('1.0.0', {} as never)
  const emits: Emit[] = []
  const socket = { connected: true, io: { engine: { transport: { writable: true } } },
    volatile: { timeout: () => ({ emitWithAck: async (_event: string, payload: unknown) => {
      const wire = payload as SendWire
      const body = answer(wire, emits) as { ok?: boolean }
      emits.push({ id: wire.id, payload, at: Date.now(), answer: body?.ok === true ? 'ok' : 'flood' })
      return body
    } }) } }
  Object.assign(transport as unknown as Record<string, unknown>, { socket, currentState: 'ready', credentials: { uid: 'me' } })
  const path: SocketPath = {
    whenSendable: async () => true, notSendableSince: () => null,
    send: (wire, signal) => transport.send(wire, signal),
    markRead: () => { throw new Error('not in this test') }
  }
  return { transport, emits, socket, path }
}

// talky's bucket by the clock: `size` at first, one more every `refillMs`; told to wait, a send is told until the next.
export function bucket(size: number, refillMs: number, clock: Clock = realClock) {
  const start = clock.now()
  let spent = 0
  return (wire: SendWire): unknown => {
    const now = clock.now(), have = size + Math.floor((now - start) / refillMs) - spent
    if (have > 0) { spent++; return ack(wire) }
    const next = start + (spent - size + 1) * refillMs
    return flood(Math.max(1, next - now))
  }
}

export const row = (wire: SendWire, sequence: number, forwardOperationId?: string): StoredIntent =>
  ({ id: wire.id, chatId: wire.chatId, sequence, state: 'queued', reason: '', wire, ...(forwardOperationId ? { forwardOperationId } : {}) }) as unknown as StoredIntent

// The drain's choosing and its answer to FLOOD_WAIT, on rows in memory. `arrive` adds rows as they are written.
export async function runQueue(path: SocketPath, rows: StoredIntent[], arrive: () => StoredIntent[] = () => [], limitMs = 30000, clock: Clock = realClock) {
  const retryAt = new Map<string, number>()
  let floodUntil = 0, callable = 0
  const accepted: { id: string; at: number }[] = []
  const live = [...rows], start = clock.now()
  for (;;) {
    live.push(...arrive())
    if (!live.length) return { accepted, callable }
    if (clock.now() - start > limitMs) throw new Error('the queue did not finish')
    const due = (id: string) => Math.max(retryAt.get(id) ?? 0, floodUntil)
    const { intent, candidates } = nextIntent(live, clock.now(), due, () => true)
    if (!intent) { await clock.sleep(Math.min(5, Math.min(...candidates.map(item => due(item.id))) - clock.now())); continue }
    try {
      await sendWithFallback(intent.wire, new AbortController().signal, path, async () => { callable++; throw new Error('the callable must not be asked') }, undefined, online)
      accepted.push({ id: intent.id, at: clock.now() })
      live.splice(live.indexOf(intent), 1)
    } catch (error) {
      if (!(error instanceof FloodWaited)) throw error
      retryAt.set(intent.id, clock.now() + error.waitMs)
      floodUntil = Math.max(floodUntil, clock.now() + error.waitMs)
    }
  }
}
