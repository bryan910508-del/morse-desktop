import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import { ChannelOperations, type ChannelOperationSession } from '../../src/main/accounts/channel-operations'
import { HistoryClears } from '../../src/main/accounts/history-clears'
import { InquirySends } from '../../src/main/accounts/inquiry-sends'
import { MorseCallableFailure } from '../../src/main/network/morse-callable'
import { executeChannelOperation, type ChannelOperationCommand } from '../../src/main/storage/channel-operation-table'
import { executeHistoryClear, type HistoryClearCommand } from '../../src/main/storage/history-clear-table'
import { executeInquirySend, type InquirySendCommand } from '../../src/main/storage/inquiry-send-table'

// Found 12-24 by a whole run on a busy Mac: a message to an inquiry room that was to go again after a second never went. The queue
// asked the clock twice, once for what may go now and once for when to wake; a wait that ended between the two was neither.
// Here the clock moves by a millisecond at every look, and a timer rings a little before its time, as Node's may.
type Queue = { load(): Promise<void>; close(): Promise<void> }
const settle = async (): Promise<void> => { for (let i = 0; i < 4; i++) await new Promise(resolve => setImmediate(resolve)) }
async function tries(early: number, make: (attempt: () => void) => { queue: Queue; enqueue(): Promise<unknown> }): Promise<number> {
  const real = { now: Date.now, set: globalThis.setTimeout, clear: globalThis.clearTimeout }
  let at = 1_800_000_000_000, count = 0, next = 0
  const waiting = new Map<number, { due: number; run(): void }>()
  Date.now = () => at++
  globalThis.setTimeout = ((run: () => void, ms = 0) => { const id = ++next; waiting.set(id, { due: at + ms, run }); return { id, unref() {}, ref() {} } }) as never
  globalThis.clearTimeout = ((timer?: { id: number }) => { if (timer) waiting.delete(timer.id) }) as never
  try {
    const { queue, enqueue } = make(() => { if (++count === 1) throw new MorseCallableFailure('not-sent', 'UNAVAILABLE') })
    await queue.load(); void enqueue(); await settle(); assert.equal(count, 1)
    for (let rung = 0; count < 2 && waiting.size && rung < 10; rung++) {
      const [id, timer] = [...waiting].sort((one, other) => one[1].due - other[1].due)[0]!
      waiting.delete(id); at = Math.max(at, timer.due - early); timer.run(); await settle()
    }
    await queue.close(); return count
  } finally { Date.now = real.now; globalThis.setTimeout = real.set; globalThis.clearTimeout = real.clear }
}
const uid = 'me1', auth = { signal: new AbortController().signal, authorize: async () => ({ idToken: 'i', appCheckToken: 'a', expiresAt: Number.MAX_SAFE_INTEGER }) }
const queues: [string, (attempt: () => void) => { queue: Queue; enqueue(): Promise<unknown> }][] = [
  ['a message to an inquiry room', attempt => {
    const db = new Database(':memory:')
    db.exec(`CREATE TABLE inquiry_sends (sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, inquiry_id TEXT NOT NULL, digest TEXT NOT NULL,
      payload TEXT NOT NULL, media BLOB, media_url TEXT, state TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);`)
    const queue = new InquirySends(uid, auth, () => {}, async <T>(command: InquirySendCommand) => executeInquirySend(db, command) as T, () => {}, { send: async () => { attempt(); return { ok: true } }, upload: async () => '' })
    return { queue, enqueue: () => queue.enqueue({ id: randomUUID().toUpperCase(), inquiryId: 'ch1_me1', message: { senderType: 'subscriber', type: 'text', text: '안녕하세요' }, preview: { kind: 'text', text: '안녕하세요' } }) }
  }],
  ['a like in a channel', attempt => {
    const db = new Database(':memory:')
    db.exec(`CREATE TABLE channel_operations (sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, target TEXT NOT NULL, kind TEXT NOT NULL, digest TEXT NOT NULL,
      payload TEXT NOT NULL, state TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);`)
    // The post is gone by the second look, which ends it.
    const session = (): ChannelOperationSession => ({ read: async () => { attempt(); return null }, close() {} }) as unknown as ChannelOperationSession
    const queue = new ChannelOperations(uid, auth, () => {}, async <T>(command: ChannelOperationCommand) => executeChannelOperation(db, command) as T, () => {}, () => {}, session, 0, () => {})
    return { queue, enqueue: () => queue.enqueue({ id: randomUUID(), kind: 'post-like', channelId: 'ch1', postId: 'p1', liked: true }) }
  }],
  ['a cleared history', attempt => {
    const db = new Database(':memory:')
    db.exec(`CREATE TABLE history_clears (sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, target TEXT NOT NULL, payload TEXT NOT NULL, state TEXT NOT NULL, created_at INTEGER NOT NULL);
      CREATE TABLE history_clear_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);`)
    const queue = new HistoryClears(() => {}, async <T>(command: HistoryClearCommand) => executeHistoryClear(db, command) as T, () => ({ newest: async () => null, call: async () => { attempt(); return { ok: true, cutoff: 1790000000009, applied: true } } }))
    return { queue, enqueue: () => queue.enqueue({ id: randomUUID(), kind: 'chat-clear-me', targetId: 'c1', seen: null, upTo: null, removeRow: false }) }
  }]
]
for (const [name, make] of queues) test(`${name} told to wait goes again, whenever the wait ends`, async () => {
  const lost: number[] = []
  for (let early = 0; early <= 12; early++) if (await tries(early, make) !== 2) lost.push(early)
  assert.deepEqual(lost, [], 'woken this many milliseconds early, it never went again')
})
