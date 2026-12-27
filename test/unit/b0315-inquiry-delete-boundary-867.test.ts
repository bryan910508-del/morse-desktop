import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { after, test } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import { ChannelInquiries, inquiryHasLater, inquiryLast, inquiryLaterQuery, inquiryRoomNow } from '../../src/main/accounts/channel-inquiries'
import { HistoryClears } from '../../src/main/accounts/history-clears'
import { DocumentWriteFailure } from '../../src/main/network/firestore-rpc'
import { documents, type FirestoreDocument, type WireObject } from '../../src/main/network/firestore-values'
import { executeHistoryClear, type HistoryClearCommand } from '../../src/main/storage/history-clear-table'
import { historyClearRequest, type HistoryClearRequest } from '../../src/shared/history-clears'

// #867 (review 12-24 17:40): an inquiry's deletion may go hours after it was pressed, and it took the room with everything in it — what the other side, or
// this person on a phone, had written since went with it. It takes what was there when it was pressed.
const db = (): Database.Database => { const made = new Database(':memory:')
  made.exec(`CREATE TABLE history_clears (sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, target TEXT NOT NULL, payload TEXT NOT NULL, state TEXT NOT NULL, created_at INTEGER NOT NULL);
    CREATE TABLE history_clear_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);`); return made }
const room = 'channel1_you', made = { seconds: 1790000000, nanoseconds: 5 }, at = (seconds: number) => ({ seconds: 1790000000 + seconds, nanoseconds: 0 })
const millis = (seconds: number): number => at(seconds).seconds * 1000
const opened: HistoryClears[] = []
after(async () => { for (const queue of opened) await queue.close() })
const until = async (check: () => boolean): Promise<void> => { const end = Date.now() + 5000; while (!check() && Date.now() < end) await new Promise(resolve => setTimeout(resolve, 5)); assert.ok(check()) }

// The server as 21af76083 keeps a room: a message changes the room's document in its own step, a boundary never goes back, a removal bound to a reading that is
// not the newest is refused.
class Server {
  online = true; exists = true; edition = 1; clearedTo: ReturnType<typeof at> | null = null; steps: string[] = []; beforeRemoval: (() => void)[] = []
  constructor(public messages: { id: string; second: number; gone?: true }[] = []) {}
  send(id: string, second: number): void { assert.ok(this.exists); this.messages.push({ id, second }); this.edition++ }
  session() { return {
    newest: async () => { throw new Error('not a chat') },
    call: async (name: string, data: Record<string, unknown>) => {
      this.steps.push(name); const upTo = data.upTo as { messageId: string; createdAtMillis: number } | undefined
      assert.ok(upTo, 'without a boundary the server clears up to now'); const to = at(upTo.createdAtMillis / 1000 - 1790000000)
      const applied = !this.clearedTo || to.seconds > this.clearedTo.seconds
      if (applied) { this.clearedTo = to; this.messages = this.messages.filter(one => at(one.second).seconds > to.seconds); this.edition++ }
      return { ok: true, cutoff: this.clearedTo!.seconds * 1000, applied }
    },
    inquiryRoom: async () => this.exists ? { made, clearedTo: this.clearedTo, version: { seconds: String(this.edition) } as WireObject } : null,
    inquiryNewest: async (_id: string, last: { seconds: number }) => { const found = this.messages.filter(one => at(one.second).seconds <= last.seconds).sort((a, b) => b.second - a.second)[0]; return found ? { id: found.id, ...at(found.second) } : null },
    inquiryLater: async (_id: string, clearedTo: { seconds: number } | null) => this.messages.some(one => !one.gone && (!clearedTo || at(one.second).seconds > clearedTo.seconds)),
    deleteInquiryRoom: async (_id: string, version: WireObject) => {
      this.beforeRemoval.shift()?.()
      if (String(version.seconds) !== String(this.edition)) { this.steps.push('changed'); throw new DocumentWriteFailure(false, 9) }
      this.steps.push('room'); this.exists = false
    }
  } }
}
function queueOn(server: Server, store = db()): { queue: HistoryClears; store: Database.Database } {
  const queue = new HistoryClears(() => { if (!server.online) throw new Error('offline') }, async <T>(command: HistoryClearCommand) => executeHistoryClear(store, command) as T, () => server.session())
  opened.push(queue); return { queue, store }
}
const ask = (rest: Partial<HistoryClearRequest>): HistoryClearRequest => ({ id: randomUUID(), kind: 'inquiry-delete', targetId: room, seen: made, upTo: null, ...rest })
const seen = (id: string, second: number): Partial<HistoryClearRequest> => ({ upTo: { messageId: id, createdAtMillis: millis(second) } })
const clear = 'clearMorseInquiryHistory'

test('pressed offline, then the other side writes: what was there goes, the new message and the room stay', async () => {
  const server = new Server([{ id: 'a', second: 10 }, { id: 'b', second: 20 }]); server.online = false
  const { queue } = queueOn(server); await queue.load(); assert.equal(await queue.enqueue(ask(seen('b', 20))), 'unconfirmed')
  server.send('later', 30); server.online = true; queue.retryNow(); await until(() => !queue.waits('inquiry-delete', room))
  assert.deepEqual([server.exists, server.messages.map(one => one.id), server.steps], [true, ['later'], [clear]])
  assert.equal(queue.stayed(room), true, 'the window is not told that it failed')
})

test('the same through a restart, the boundary kept with the request', async () => {
  const server = new Server([{ id: 'a', second: 10 }]), store = db(); server.online = false
  const before = queueOn(server, store).queue; await before.load(); await before.enqueue(ask(seen('a', 10))); await before.close()
  server.send('mine-from-the-phone', 40); server.online = true
  const { queue } = queueOn(server, store); await queue.load(); await until(() => !queue.waits('inquiry-delete', room))
  assert.deepEqual([server.exists, server.messages.map(one => one.id)], [true, ['mine-from-the-phone']])
})

test('a message sent between the last look and the removal is not taken with the room', async () => {
  const server = new Server([{ id: 'a', second: 10 }]); server.beforeRemoval.push(() => server.send('just now', 50))
  const { queue } = queueOn(server); await queue.load(); assert.equal(await queue.enqueue(ask(seen('a', 10))), 'done')
  assert.deepEqual([server.exists, server.messages.map(one => one.id), server.steps], [true, ['just now'], [clear, 'changed']])
  // Changed by something else — it was read on another device: read again, and removed.
  const read = new Server([{ id: 'a', second: 10 }]); read.beforeRemoval.push(() => { read.edition++ })
  const two = queueOn(read).queue; await two.load(); assert.equal(await two.enqueue(ask(seen('a', 10))), 'done')
  assert.deepEqual([read.exists, read.steps, two.stayed(room)], [false, [clear, 'changed', 'room'], false])
})

test('one that keeps changing waits its turn and is not given up', async () => {
  const server = new Server([{ id: 'a', second: 10 }]); for (let time = 0; time < 3; time++) server.beforeRemoval.push(() => { server.edition++ })
  const { queue } = queueOn(server); await queue.load(); assert.equal(await queue.enqueue(ask(seen('a', 10))), 'unconfirmed')
  assert.deepEqual([server.exists, queue.waits('inquiry-delete', room)], [true, true])
  queue.retryNow(); await until(() => !server.exists)
})

test('nothing came since: the room goes, one that never had a message and one whose messages ran out too', async () => {
  const plain = new Server([{ id: 'a', second: 10 }]), one = queueOn(plain).queue; await one.load(); assert.equal(await one.enqueue(ask(seen('a', 10))), 'done'); assert.deepEqual([plain.exists, plain.steps], [false, [clear, 'room']])
  const empty = new Server(), two = queueOn(empty).queue; await two.load(); assert.equal(await two.enqueue(ask({})), 'done'); assert.deepEqual([empty.exists, empty.steps], [false, ['room']], 'nothing to clear')
  const written = new Server(); written.online = false; const three = queueOn(written).queue; await three.load(); await three.enqueue(ask({}))
  written.send('first', 5); written.online = true; three.retryNow(); await until(() => !three.waits('inquiry-delete', room)); assert.deepEqual([written.exists, written.steps], [true, []])
  const over = new Server([{ id: 'ended', second: 10, gone: true }]), four = queueOn(over).queue; await four.load(); assert.equal(await four.enqueue(ask({ last: at(10) })), 'done'); assert.equal(over.exists, false)
})

test('a line that names no message: the last one at that time is found once, and the request keeps it', async () => {
  const server = new Server([{ id: 'a', second: 10 }, { id: 'later', second: 30 }]), store = db(), { queue } = queueOn(server, store); await queue.load()
  const session = server.session(), calls: unknown[] = []; server.session = () => ({ ...session, call: async (name, data) => { calls.push(data); if (calls.length === 1) throw new Error('gone offline'); return session.call(name, data) } })
  assert.equal(await queue.enqueue(ask({ last: at(12) })), 'unconfirmed')
  const [row] = (executeHistoryClear(store, { kind: 'history-clear-list' }) as { rows: { request: HistoryClearRequest }[] }).rows; assert.deepEqual(row?.request.upTo, { messageId: 'a', createdAtMillis: millis(10) })
  queue.retryNow(); await until(() => !queue.waits('inquiry-delete', room)); assert.deepEqual(calls[0], calls[1]); assert.deepEqual(server.messages.map(one => one.id), ['later'])
})

test('written in again before it went: the room stays without a word; pressed again, it is asked about anew', async () => {
  const server = new Server([{ id: 'a', second: 10 }]); server.online = false
  const { queue } = queueOn(server); await queue.load(); await queue.enqueue(ask(seen('a', 10))); await queue.withdraw('inquiry-delete', room); assert.equal(queue.stayed(room), true)
  await queue.enqueue(ask(seen('a', 10))); assert.equal(queue.stayed(room), false)
})

const stamp = (value: { seconds: number; nanoseconds: number }): WireObject => ({ timestampValue: { seconds: String(value.seconds), nanos: value.nanoseconds } })
const doc = (fields: Record<string, WireObject>, updateTime?: WireObject): FirestoreDocument => ({ name: `${documents}/channelInquiries/${room}`, fields, ...(updateTime ? { updateTime } : {}) })
test('the boundary is the room\'s last message as the press shows it', () => {
  const line = { lastMessageAt: stamp({ ...at(20), nanoseconds: 7999999 }), lastMessageId: { stringValue: 'b' } }
  assert.deepEqual(inquiryLast(doc(line), []), { upTo: { messageId: 'b', createdAtMillis: millis(20) + 7 } }, 'rounded down')
  assert.deepEqual(inquiryLast(doc(line), [{ id: 'b', createdAt: millis(20) + 7 }, { id: 'c', createdAt: millis(21) + 0.5 }, { id: 'sending', createdAt: null }]), { upTo: { messageId: 'c', createdAtMillis: millis(21) } }, 'the open room is ahead of the list')
  assert.deepEqual(inquiryLast(doc(line), [{ id: 'a', createdAt: millis(10) }]), { upTo: { messageId: 'b', createdAtMillis: millis(20) + 7 } }, 'or behind it')
  assert.deepEqual(inquiryLast(doc({ ...line, lastMessageId: { stringValue: '' } }), []), { upTo: null, last: { ...at(20), nanoseconds: 7999999 } })
  assert.deepEqual(inquiryLast(doc({}), []), { upTo: null }); assert.deepEqual(inquiryLast(doc({}), [{ id: 'a', createdAt: millis(10) }]), { upTo: { messageId: 'a', createdAtMillis: millis(10) } })
})

test('the room as it is read, and what counts as later', () => {
  const version = { seconds: '7', nanos: 3 }
  assert.deepEqual(inquiryRoomNow(doc({ createdAt: stamp(made), historyRevokedAt: stamp(at(10)) }, version)), { made, clearedTo: at(10), version })
  assert.equal(inquiryRoomNow(doc({ createdAt: stamp(made) }, version)).clearedTo, null); assert.throws(() => inquiryRoomNow(doc({ createdAt: stamp(made) })))
  assert.equal((inquiryLaterQuery(null) as { where?: unknown }).where, undefined); assert.match(JSON.stringify(inquiryLaterQuery(at(10))), /"op":"GREATER_THAN","value":\{"timestampValue":\{"seconds":"1790000010","nanos":0\}\}/)
  const ends = (second: number): FirestoreDocument => doc({ deleteAt: stamp(at(second)) }), now = millis(100)
  assert.deepEqual([inquiryHasLater([], now), inquiryHasLater([ends(50)], now), inquiryHasLater([ends(50), ends(150)], now), inquiryHasLater([doc({})], now)], [false, false, true, true])
  assert.equal(inquiryHasLater(Array.from({ length: 20 }, () => ends(50)), now), true, 'a full page of ended ones may hide one that is not')
})

test('the press sends it, and a stored request keeps it', async () => {
  const held = doc({ channelId: { stringValue: 'channel1' }, channelOwnerId: { stringValue: 'owner' }, subscriberId: { stringValue: 'you' }, createdAt: stamp(made), lastMessageAt: stamp(at(20)), lastMessageId: { stringValue: 'b' } })
  const sent: HistoryClearRequest[] = [], inquiries = new ChannelInquiries('you', { signal: new AbortController().signal } as never, () => { throw new Error('offline') }, (() => null) as never, () => false, () => {}, async () => {},
    async () => {}, () => false, async request => { sent.push(request); return 'unconfirmed' }, () => true, () => held)
  await inquiries.deleteRoom(room); inquiries.close(); assert.deepEqual([sent[0]?.seen, sent[0]?.upTo, sent[0]?.last], [made, { messageId: 'b', createdAtMillis: millis(20) }, undefined])
  const kept = ask({ last: at(12) }); assert.deepEqual(historyClearRequest(JSON.parse(JSON.stringify(kept))), kept)
  assert.throws(() => historyClearRequest({ ...kept, kind: 'inquiry-clear' })); assert.throws(() => historyClearRequest({ ...kept, last: { seconds: -1, nanoseconds: 0 } }))
  const rpc = readFileSync('src/main/network/firestore-rpc.ts', 'utf8'), main = readFileSync('src/main/index.ts', 'utf8')
  assert.match(rpc, /delete: `\$\{documents\}\/channelInquiries\/\$\{inquiryId\}`, currentDocument: \{ updateTime \}/); assert.match(main, /account\.historyClears\.stayed\(id\)/)
})
