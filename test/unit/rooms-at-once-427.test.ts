import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { OutboxPump } from '../../src/main/messaging/outbox'
import { FloodWaited, NotEmitted, ServerRejection } from '../../src/main/network/contracts'
import type { StoredIntent } from '../../src/main/storage/delivery-protocol'
import type { SendWire } from '../../src/shared/model'

// #427 (review 12-20): the account sent one message at a time, whatever its room, each waiting for the one before it to
// be answered (≈ 0.7 s). tdesktop holds back only a room's own messages (data_histories.cpp:1177-1193,
// .afterRequest(history->sendRequestId)); other rooms' go at once. Here the real queue (OutboxPump) runs on rows in
// memory, with a sender whose answers the test gives.
const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))
const until = async (ready: () => boolean, what: string, limitMs = 6000): Promise<void> => {
  const end = Date.now() + limitMs
  while (!ready()) { if (Date.now() > end) throw new Error(`not in ${limitMs} ms: ${what}`); await sleep(2) }
}
type Sent = { id: string; chatId: string; at: number }
type Answer = (wire: SendWire, nth: number, signal: AbortSignal) => Promise<void>

function queue(t: TestContext, answer: Answer) {
  const rows: StoredIntent[] = [], sent: Sent[] = [], done: string[] = [], failed: string[] = []
  const flying = new Map<string, string>()
  let most = 0, sameRoom = 0, sequence = 0
  const dialogs = new Map<string, unknown>()
  const auth = { signal: new AbortController().signal, storageScope: 'test', sender: { ready: true,
    async send(wire: SendWire, signal: AbortSignal) {
      if ([...flying.values()].includes(wire.chatId)) sameRoom++
      flying.set(wire.id, wire.chatId); most = Math.max(most, flying.size)
      sent.push({ id: wire.id, chatId: wire.chatId, at: Date.now() })
      const gone = new Promise<never>((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('lost')), { once: true }))
      try { await Promise.race([answer(wire, sent.filter(item => item.id === wire.id).length, signal), gone]) } finally { flying.delete(wire.id) }
      return {}
    } } }
  const pump = new OutboxPump('me', '/nowhere', auth as never, new Promise<void>(() => {}),
    () => ({ ready: true, dialogs, reader: { query: async () => [] } }) as never, () => {}, () => {})
  const inner = pump as unknown as Record<string, unknown> & { kick(): void; pause(): void; drain: unknown }
  const at = (id: string) => rows.findIndex(row => row.id === id)
  inner.opening = Promise.resolve(); inner.initialized = true
  inner.repository = { async call(command: { kind: string; id: string; state: StoredIntent['state']; reason: string; discarded: boolean }) {
    const row = rows[at(command.id)]
    switch (command.kind) {
      case 'list': return rows.map(item => ({ ...item }))
      case 'claim': if (row?.state !== 'queued') return false; row.state = 'uncertain'; row.reason = 'ack-pending'; return true
      case 'release-unemitted': if (row?.state === 'uncertain' && row.reason === 'ack-pending') { row.state = 'queued'; row.reason = '' } return null
      case 'state': if (row) { row.state = command.state; row.reason = command.reason; if (command.state === 'failed') failed.push(command.id) } return null
      case 'finish': if (row) { rows.splice(at(command.id), 1); if (!command.discarded) done.push(command.id) } return null
      default: return []
    } }, close: async () => {} }
  const write = (id: string, chatId: string, forwardOperationId?: string): void => {
    if (!dialogs.has(chatId)) dialogs.set(chatId, { id: chatId, kind: 'group', participantUids: ['me'], composeAccess: true, canSend: true })
    rows.push({ id, chatId, sequence: ++sequence, state: 'queued', reason: '', createdAt: sequence,
      wire: { id, chatId, senderId: 'me', type: 'text', text: id }, ...(forwardOperationId ? { forwardOperationId } : {}) } as unknown as StoredIntent)
  }
  t.after(() => pump.close(false))
  return { rows, sent, done, failed, write, inner, pump, kick: () => inner.kick(), flying: () => flying.size, most: () => most, sameRoom: () => sameRoom }
}
const inOrder = (ids: string[], chatId: string, sent: Sent[]) => assert.deepEqual([...new Set(sent.filter(item => item.chatId === chatId).map(item => item.id))], ids)

test('#427 A1: messages of different rooms go at once, four at most, and one taking long holds back no other room', async t => {
  let free = (): void => {}
  const q = queue(t, wire => wire.id === 'a1' ? new Promise(resolve => { free = resolve }) : sleep(20))
  q.write('a1', 'a'); q.write('a2', 'a'); for (const room of 'bcdefg') q.write(`${room}1`, room)
  q.kick()
  await until(() => q.done.length === 6, 'the six other rooms\' messages, the first one still unanswered')
  assert.ok(!q.sent.some(item => item.id === 'a2'), 'its own room\'s next waits for it')
  assert.equal(q.most(), 4)
  free(); await until(() => q.rows.length === 0, 'the rest')
  inOrder(['a1', 'a2'], 'a', q.sent)
})

test('#427 A2: a message written in another room while one is on its way goes right away', async t => {
  let free = (): void => {}
  const q = queue(t, wire => wire.id === 'a1' ? new Promise(resolve => { free = resolve }) : sleep(5))
  q.write('a1', 'a'); q.kick(); await until(() => q.flying() === 1, 'the first on its way')
  const at = Date.now(); q.write('b1', 'b'); q.kick()
  await until(() => q.done.includes('b1'), 'the other room\'s message')
  assert.ok(Date.now() - at < 1000)
  free(); await until(() => q.rows.length === 0, 'the first')
})

test('#427 A3: within a room one at a time, in the order written — three rooms of 25', async t => {
  const q = queue(t, () => sleep(Math.random() * 6))
  const ids: Record<string, string[]> = { a: [], b: [], c: [] }
  for (let index = 0; index < 25; index++) for (const room of ['a', 'b', 'c']) { const id = `${room}${index}`; ids[room]!.push(id); q.write(id, room) }
  q.kick(); await until(() => q.rows.length === 0, 'all 75')
  assert.equal(q.sameRoom(), 0); assert.equal(q.sent.length, 75, 'each once'); assert.equal(q.most(), 3)
  for (const room of ['a', 'b', 'c']) inOrder(ids[room]!, room, q.sent)

})

test('#427 A4: a suspension told to some of four puts them back, the others\' answers count, and nothing goes before its end', async t => {
  let suspended = true
  const q = queue(t, async wire => { await sleep(wire.id === 'a1' ? 40 : 10); if (suspended && wire.id !== 'a1') throw new ServerRejection('SUSPENDED') })
  q.inner.suspension = { refresh: () => sleep(60), resumeDelay: () => 300 }
  for (const room of 'abcdef') q.write(`${room}1`, room)
  q.kick(); await until(() => q.flying() === 0 && q.sent.length === 4 && q.done.length === 1, 'four asked, one taken')
  await sleep(120); assert.equal(q.sent.length, 4, 'the other rooms wait too'); assert.deepEqual(q.rows.map(row => row.state), Array(5).fill('queued'))
  suspended = false
  await until(() => q.rows.length === 0, 'the rest after it')
  assert.deepEqual(q.failed, []); assert.equal(new Set(q.done).size, 6); assert.equal(q.done.length, 6)
})

test('#427 A5: told to wait (FLOOD_WAIT), they go back and the queue asks one at a time until two in a row are taken', async t => {
  // talky's bucket made short: four at first, then one each time it is past its time.
  let have = 4, nextAt = 0, refused = 0
  const q = queue(t, async () => {
    await sleep(4)
    if (have > 0) { have--; return }
    if (Date.now() >= nextAt && nextAt) { nextAt = Date.now() + 60; return }
    nextAt ||= Date.now() + 60; refused++; throw new FloodWaited('FLOOD_WAIT', Math.max(1, nextAt - Date.now()) + 5)
  })
  for (let index = 0; index < 12; index++) q.write(`m${index}`, `r${index}`)
  q.kick(); await until(() => q.rows.length === 0, 'all twelve')
  assert.deepEqual(q.failed, []); assert.equal(new Set(q.done).size, 12)
  assert.ok(refused <= 4 + 8, `${refused} refused: four at the first wait, then one at most for each taken`)

})

test('#427 A6: the connection lost with four on their way — all go back and go again under their own ids, none lost, none failed', async t => {
  let cut = true
  const q = queue(t, async (_wire, _nth, signal) => {
    if (!cut) return sleep(3)
    await new Promise<void>((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('lost')), { once: true }))
  })
  for (const room of 'abcde') { q.write(`${room}1`, room); q.write(`${room}2`, room) }
  q.kick(); await until(() => q.flying() === 4, 'four on their way')
  q.inner.pause(); cut = false; await until(() => q.flying() === 0, 'all let go'); await sleep(20); q.kick()
  await until(() => q.rows.length === 0, 'all ten after it', 12000)
  assert.deepEqual(q.failed, []); assert.equal(new Set(q.done).size, 10); assert.equal(q.done.length, 10); assert.equal(q.sameRoom(), 0)
  for (const room of 'abcde') inOrder([`${room}1`, `${room}2`], room, q.sent)

})

test('#427 A7: one that never left (NotEmitted) goes back; the others on their way are waited for, and the queue looks again', async t => {
  let offline = true
  const q = queue(t, async wire => { if (offline && wire.id !== 'a1') throw new NotEmitted(); await sleep(30) })
  for (const room of 'abcdef') q.write(`${room}1`, room)
  q.kick(); await until(() => q.done.length === 1, 'the one that left')
  assert.ok(q.sent.length <= 4, 'no other is tried on a line that takes none'); offline = false
  await until(() => q.rows.length === 0, 'the rest, after 2 s'); assert.deepEqual(q.failed, []); assert.equal(q.done.length, 6)
})

test('#427 A8: a message written during a large forward takes the next free place, and each room keeps the forward\'s order', async t => {
  const q = queue(t, () => sleep(8))
  const own: Record<string, string[]> = {}
  for (let index = 0; index < 70; index++) { const room = `r${index % 10}`, id = `copy-${index}`; (own[room] ??= []).push(id); q.write(id, room, 'forward-1') }
  q.kick(); await until(() => q.sent.length >= 12, 'the forward under way')
  const before = q.sent.length; q.write('written', 'w'); q.kick()
  await until(() => q.sent.some(item => item.id === 'written'), 'the written one')
  assert.ok(q.sent.findIndex(item => item.id === 'written') - before <= 4, 'not behind the forward')
  await until(() => q.rows.length === 0, 'all'); assert.equal(q.sent.length, 71); assert.equal(q.sameRoom(), 0); assert.equal(q.most(), 4)
  for (const room of Object.keys(own)) inOrder(own[room]!, room, q.sent)

})
