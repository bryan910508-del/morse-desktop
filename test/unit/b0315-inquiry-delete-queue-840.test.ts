import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { after, test } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import { HistoryClears } from '../../src/main/accounts/history-clears'
import { ChannelInquiries, inquiryMadeAt } from '../../src/main/accounts/channel-inquiries'
import { DocumentWriteFailure } from '../../src/main/network/firestore-rpc'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'
import { MorseCallableFailure } from '../../src/main/network/morse-callable'
import { executeHistoryClear, type HistoryClearCommand } from '../../src/main/storage/history-clear-table'
import type { HistoryClearRequest } from '../../src/shared/history-clears'

// #840 (review 12-24 17:16): an inquiry's deletion goes by the device queue, as a private chat's does. Its answer lost, or the connection gone between its
// two steps, left the room there with nobody to finish it.
const db = (): Database.Database => { const made = new Database(':memory:')
  made.exec(`CREATE TABLE history_clears (sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, target TEXT NOT NULL, payload TEXT NOT NULL, state TEXT NOT NULL, created_at INTEGER NOT NULL);
    CREATE TABLE history_clear_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);`); return made }
const seen = { messageId: 'm1', createdAtMillis: 1790000000000 }, version = { seconds: '1', nanos: 1 }
const first = { seconds: 1790000000, nanoseconds: 5 }, again = { seconds: 1790009999, nanoseconds: 5 }, room = 'channel1_you'
const opened: HistoryClears[] = []
after(async () => { for (const queue of opened) await queue.close() })
type Fault = (() => void) | undefined
function rig(store = db()) {
  const server = { made: first as typeof first | null, steps: [] as string[], clear: [] as Fault[], remove: [] as Fault[], read: [] as Fault[], online: true }
  const queue = new HistoryClears(() => { if (!server.online) throw new Error('offline') }, async <T>(command: HistoryClearCommand) => executeHistoryClear(store, command) as T, () => ({
    newest: async () => { throw new Error('a deletion looks for no boundary') },
    call: async (name, data) => { server.steps.push(name); assert.deepEqual(data, { inquiryId: room, upTo: seen }); server.clear.shift()?.(); return { ok: true, cutoff: 1, applied: true } },
    inquiryRoom: async () => { server.read.shift()?.(); return server.made && { made: server.made, clearedTo: null, version } },
    inquiryLater: async () => false,
    deleteInquiryRoom: async (_id, at) => { assert.equal(at, version); server.steps.push('room'); server.remove.shift()?.(); server.made = null }
  }))
  opened.push(queue); return { server, queue, store }
}
const ask = (made: HistoryClearRequest['seen'] = first): HistoryClearRequest => ({ id: randomUUID(), kind: 'inquiry-delete', targetId: room, seen: made, upTo: seen })
const lost = () => { throw new MorseCallableFailure('unknown', 'UNAVAILABLE') }, dropped = () => { throw new DocumentWriteFailure(true, 14) }
const until = async (check: () => boolean): Promise<void> => { const end = Date.now() + 5000; while (!check() && Date.now() < end) await new Promise(resolve => setTimeout(resolve, 5)); assert.ok(check()) }

test('its history, then the room; a lost answer to either goes again until the room is gone', async () => {
  const one = rig(); await one.queue.load(); assert.equal(await one.queue.enqueue(ask()), 'done')
  assert.deepEqual(one.server.steps, ['clearMorseInquiryHistory', 'room']); await until(() => !one.queue.waits('inquiry-delete', room))
  for (const step of ['clear', 'remove'] as const) {
    const two = rig(); await two.queue.load(); two.server[step].push(step === 'clear' ? lost : dropped)
    assert.equal(await two.queue.enqueue(ask()), 'unconfirmed'); assert.equal(two.queue.waits('inquiry-delete', room), true, 'still at it')
    two.queue.retryNow(); await until(() => two.server.made === null && !two.queue.waits('inquiry-delete', room))
  }
})

test('pressed with no connection it is kept, through a restart too, and goes when it can', async () => {
  const store = db(), off = rig(store); off.server.online = false; await off.queue.load()
  assert.equal(await off.queue.enqueue(ask()), 'unconfirmed'); assert.deepEqual(off.server.steps, []); await off.queue.close()
  const next = rig(store); await next.queue.load(); await until(() => next.server.made === null)
})

test('only the room asked to go: one gone already is done, and one made again under its id stays', async () => {
  const gone = rig(); await gone.queue.load(); gone.server.made = null
  assert.equal(await gone.queue.enqueue(ask()), 'done'); assert.deepEqual(gone.server.steps, [])
  // It did go, its answer was lost, and the person wrote to the channel again before the queue came back to it.
  const anew = rig(); await anew.queue.load(); anew.server.remove.push(() => { anew.server.made = again; dropped() })
  assert.equal(await anew.queue.enqueue(ask()), 'unconfirmed'); anew.queue.retryNow(); await until(() => !anew.queue.waits('inquiry-delete', room))
  assert.deepEqual([anew.server.made, anew.server.steps], [again, ['clearMorseInquiryHistory', 'room']], 'neither step again')
})

test('written in again before it went, the room is wanted: the deletion is let go, even between its steps', async () => {
  const waiting = rig(); await waiting.queue.load(); waiting.server.clear.push(lost); await waiting.queue.enqueue(ask())
  await waiting.queue.withdraw('inquiry-delete', room); waiting.queue.retryNow(); await new Promise(resolve => setTimeout(resolve, 30))
  assert.deepEqual([waiting.server.made, waiting.server.steps.length], [first, 1])
  const between = rig(); await between.queue.load(); let taken: Promise<void> | null = null
  between.server.clear.push(() => { taken = between.queue.withdraw('inquiry-delete', room) })
  const pressed = between.queue.enqueue(ask()); await until(() => taken !== null); await taken; await pressed
  await until(() => !between.queue.waits('inquiry-delete', room)); assert.deepEqual([between.server.made, between.server.steps], [first, ['clearMorseInquiryHistory']], 'the room itself stays')
})

test('the server\'s refusal ends it with its words, unless the room is gone by then', async () => {
  const refused = () => { throw new MorseCallableFailure('answered', 'PERMISSION_DENIED') }
  const no = rig(); await no.queue.load(); no.server.clear.push(refused); await assert.rejects(no.queue.enqueue(ask()), { message: '문의를 삭제하지 못했습니다.' }); await until(() => !no.queue.waits('inquiry-delete', room))
  const other = rig(); await other.queue.load(); other.server.clear.push(() => { other.server.made = null; refused() }); assert.equal(await other.queue.enqueue(ask()), 'done', 'the other side deleted it first')
  const read = rig(); await read.queue.load(); read.server.read.push(() => { throw new Error('offline') }); assert.equal(await read.queue.enqueue(ask()), 'unconfirmed'); assert.deepEqual(read.server.steps, [])
})

test('the press takes the room from the lists, so it needs no connection, and what still waits for the room goes with it', async () => {
  const doc = { name: `${documents}/channelInquiries/${room}`, fields: { channelId: { stringValue: 'channel1' }, channelOwnerId: { stringValue: 'owner' }, subscriberId: { stringValue: 'you' }, createdAt: { timestampValue: { seconds: '1790000000', nanos: 5 } } } } as unknown as FirestoreDocument
  assert.deepEqual(inquiryMadeAt(doc), first)
  const steps: unknown[] = [], inquiries = new ChannelInquiries('you', { signal: new AbortController().signal } as never, () => { throw new Error('offline') }, (() => null) as never, () => false, () => {}, async () => {},
    async id => { steps.push(id) }, () => false, async request => { steps.push([request.kind, request.targetId, request.seen]); return 'unconfirmed' }, () => true, () => doc)
  assert.equal(await inquiries.deleteRoom(room), 'unconfirmed'); assert.deepEqual(steps, [room, ['inquiry-delete', room, first]]); inquiries.close()
  const session = readFileSync('src/main/accounts/session.ts', 'utf8'), main = readFileSync('src/main/index.ts', 'utf8')
  assert.match(session, /async request => \{ await this\.historyClears\.withdraw\('inquiry-delete', request\.inquiryId\); return this\.inquirySends\.enqueue\(request\) \}/)
  assert.match(main, /account\.historyClears\.waits\('inquiry-delete', id\)/)
})
