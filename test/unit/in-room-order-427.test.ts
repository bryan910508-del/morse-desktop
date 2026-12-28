import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test, { type TestContext } from 'node:test'
import * as outbox from '../../src/main/messaging/outbox'
import * as fallback from '../../src/main/messaging/send-fallback'
import { FloodWaited, ServerRejection, SocketUnanswered } from '../../src/main/network/contracts'
import type { StoredIntent } from '../../src/main/storage/delivery-protocol'
import type { SendAcknowledgement, SendWire } from '../../src/shared/model'

// #427 in one room, steps 2 and 3 (reports/desktop/2026-12-20-427-in-room-design.md; contracts/401-send-after.md; review 12-20 15:5x): a room's
// messages go without waiting for each other, each naming the one before it, five of a room and ten of an account at most — only while the server
// says it keeps that order (`send-after`). Here the real queue and the real fallback run against a line with a round trip and a server with
// talky's own rules (4a12abf morse-message-authority.js:745-760): one room in order, AFTER_NOT_ACCEPTED where the one named was not taken.
const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))
const until = async (ready: () => boolean, what: string, limitMs = 9000): Promise<void> => { const end = Date.now() + limitMs; while (!ready()) { if (Date.now() > end) throw new Error(`not in ${limitMs} ms: ${what}`); await sleep(2) } }
type Order = { trip?: number; order?: boolean; functions?: () => boolean; lookup?: (at: string) => Promise<void>; refuse?: (wire: SendWire, nth: number) => Error | null }

function rig(t: TestContext, options: Order = {}) {
  const trip = options.trip ?? 40, rows: StoredIntent[] = [], stored: string[] = [], arrived: { id: string; after?: string; way: string }[] = [], failed: string[] = [], dialogs = new Map<string, unknown>()
  const accepted = new Set<string>(), tries = new Map<string, number>(), state = { order: options.order ?? true, dead: false, line: {} }
  let flying = 0, most = 0, sequence = 0; const perRoom = new Map<string, number>(); let mostRoom = 0
  // How many sends had to wait for one another, end to end: counted, not timed (a slow machine's timers make every trip longer, 12-24 on Windows).
  let rounds = 0
  const take = (wire: SendWire, way: string, after?: string): SendAcknowledgement => {
    arrived.push({ id: wire.id, ...(after ? { after } : {}), way }); const nth = (tries.get(wire.id) ?? 0) + 1; tries.set(wire.id, nth)
    const ack = { id: wire.id, chatId: wire.chatId, senderId: 'me', createdAt: 1, alreadyExisted: accepted.has(wire.id) }
    if (accepted.has(wire.id)) return ack
    if (after && !accepted.has(after)) throw new ServerRejection('AFTER_NOT_ACCEPTED')
    const refusal = options.refuse?.(wire, nth); if (refusal) throw refusal
    accepted.add(wire.id); stored.push(wire.id); return ack
  }
  const path = { turns: new fallback.RoomTurns(), whenSendable: async () => true, notSendableSince: () => null, silent: () => state.dead, inOrder: () => state.order && !state.dead ? state.line : null,
    quiet: (signal: AbortSignal) => new Promise<void>(resolve => { const look = setInterval(() => { if (state.dead) { clearInterval(look); resolve() } }, 5); signal.addEventListener('abort', () => clearInterval(look), { once: true }) }),
    markRead: async () => { throw new Error('unused') },
    send: async (wire: SendWire, signal: AbortSignal, after?: string) => {
      const round = rounds + 1; flying++; most = Math.max(most, flying); perRoom.set(wire.chatId, (perRoom.get(wire.chatId) ?? 0) + 1); mostRoom = Math.max(mostRoom, perRoom.get(wire.chatId)!)
      try { await sleep(trip / 2); if (state.dead) { await sleep(400); throw new SocketUnanswered('', 'disconnected') }
        let answer: SendAcknowledgement | unknown, error: unknown = null; try { answer = take(wire, 'socket', after) } catch (reason) { error = reason }
        await sleep(trip / 2); if (signal.aborted) throw new Error('lost'); if (state.dead) { await sleep(400); throw new SocketUnanswered('', 'disconnected') } if (error) throw error; return answer as SendAcknowledgement
      } finally { rounds = Math.max(rounds, round); flying--; perRoom.set(wire.chatId, perRoom.get(wire.chatId)! - 1) }
    } }
  const callable: fallback.CallablePath = async (_name, data) => { await sleep(trip); if (options.functions?.() === false) throw new Error('no way'); const ack = take(data as unknown as SendWire, 'callable'); return { ok: true, persistedByServer: true, serverOwnedMessage: true, ...ack } }
  const online = { online: true, onlineSince: 0, whenOnline: async () => {} }
  const auth = { signal: new AbortController().signal, storageScope: 'test', sender: { ready: true, get inOrder() { return path.inOrder() !== null },
    send: (wire: SendWire, signal: AbortSignal) => fallback.sendWithFallback(wire, signal, path as never, callable, undefined, online) } }
  const pump = new outbox.OutboxPump('me', '/nowhere', auth as never, new Promise<void>(() => {}), () => ({ ready: true, dialogs, reader: { query: async (at: string) => { await options.lookup?.(at); return [] } } }) as never, () => {}, () => {})
  const inner = pump as unknown as Record<string, unknown> & { kick(): void; pause(): void }, at = (id: string) => rows.findIndex(row => row.id === id)
  inner.opening = Promise.resolve(); inner.initialized = true
  inner.repository = { async call(command: { kind: string; id: string; state: StoredIntent['state']; reason: string }) {
    const row = rows[at(command.id)]
    switch (command.kind) {
      case 'list': return rows.map(item => ({ ...item }))
      case 'claim': if (row?.state !== 'queued') return false; row.state = 'uncertain'; row.reason = 'ack-pending'; return true
      case 'release-unemitted': if (row?.state === 'uncertain' && row.reason === 'ack-pending') { row.state = 'queued'; row.reason = '' } return null
      case 'state': if (row) { row.state = command.state; row.reason = command.reason; if (command.state === 'failed') failed.push(command.id) } return null
      case 'finish': if (row) rows.splice(at(command.id), 1); return null
      default: return []
    } }, close: async () => {} }
  const write = (id: string, chatId: string, extra: { forwardOperationId?: string; peerUid?: string } = {}): void => {
    dialogs.set(chatId, { id: chatId, kind: 'group', participantUids: ['me'], composeAccess: true, canSend: true })
    rows.push({ id, chatId, sequence: ++sequence, state: 'queued', reason: '', createdAt: sequence, wire: { id, chatId, senderId: 'me', type: 'text', text: id, ...(extra.peerUid ? { peerUid: extra.peerUid } : {}) },
      ...(extra.forwardOperationId ? { forwardOperationId: extra.forwardOperationId } : {}) } as unknown as StoredIntent) }
  t.after(() => pump.close(false))
  return { rows, stored, arrived, failed, write, state, inner, kick: () => inner.kick(), most: () => most, mostRoom: () => mostRoom, rounds: () => rounds, left: () => rows.filter(row => row.state !== 'failed').length }
}
const ids = (n: number, room = 'm'): string[] => Array.from({ length: n }, (_, i) => `${room}${i}`)

test('#427 ③ twenty-five of one room: in order, once each, five on their way, and not twenty-five round trips', async t => {
  const q = rig(t, { trip: 60 }); for (const id of ids(25)) q.write(id, 'a'); q.kick(); await until(() => !q.rows.length, 'all')
  assert.deepEqual(q.stored, ids(25)); assert.equal(q.arrived.length, 25); assert.equal(q.mostRoom(), 5); assert.ok(q.rounds() < 25 * 0.6, `${q.rounds()} round trips`)
  for (const [i, one] of q.arrived.entries()) if (one.after) assert.equal(one.after, `m${i - 1}`)
  assert.ok(q.arrived.filter(one => one.after).length >= 15)
})

test('#427 ③ a forward of twenty-five copies too, and a message written meanwhile in another room goes right away', async t => {
  const q = rig(t); for (const id of ids(25)) q.write(id, 'a', { forwardOperationId: 'f1' }); q.kick(); await until(() => q.stored.length > 3, 'under way')
  const before = q.stored.length; q.write('w', 'b'); q.kick(); await until(() => q.stored.includes('w'), 'the written one'); assert.ok(q.stored.indexOf('w') - before <= 12)
  await until(() => !q.rows.length, 'all'); assert.deepEqual(q.stored.filter(id => id !== 'w'), ids(25)); assert.equal(q.mostRoom(), 5)
})

test('#427 ② ③ a server that does not say it keeps the order: one at a time in a room, no `after`, as before', async t => {
  const q = rig(t, { order: false, trip: 10 }); for (const id of ids(8)) q.write(id, 'a'); q.kick(); await until(() => !q.rows.length, 'all')
  assert.deepEqual(q.stored, ids(8)); assert.equal(q.mostRoom(), 1); assert.equal(q.rounds(), 8); assert.ok(q.arrived.every(one => !one.after))
})

test('#427 ③ ten of an account at most, four rooms at most', async t => {
  const q = rig(t); for (let i = 0; i < 12; i++) for (const room of 'abcdef') q.write(`${room}${i}`, room); q.kick(); await until(() => !q.rows.length, 'all', 15000)
  assert.ok(q.most() <= 10, `${q.most()}`); assert.ok(q.most() >= 8); assert.ok(q.mostRoom() <= 5)
  for (const room of 'abcdef') assert.deepEqual(q.stored.filter(id => id[0] === room), ids(12, room))
})

test('#427 ② the third refused for good stands alone: the later ones, told AFTER_NOT_ACCEPTED, go again in order and none is marked failed', async t => {
  const q = rig(t, { refuse: wire => wire.id === 'm2' ? new ServerRejection('INVALID_PAYLOAD') : null }); for (const id of ids(9)) q.write(id, 'a'); q.kick(); await until(() => q.left() === 0, 'the others')
  assert.deepEqual(q.failed, ['m2']); assert.deepEqual(q.stored, ids(9).filter(id => id !== 'm2'))
})

test('#427 ② the third told to wait: the later ones go back too, nothing overtakes, then one at a time until two are taken', async t => {
  const q = rig(t, { refuse: (wire, nth) => wire.id === 'm2' && nth === 1 ? new FloodWaited('', 300) : null }); for (const id of ids(12)) q.write(id, 'a'); q.kick(); await until(() => !q.rows.length, 'all')
  assert.deepEqual(q.failed, []); assert.deepEqual(q.stored, ids(12))
})

test('#427 ② the line dies with five on their way: they go on by the callable one by one, in order, none twice, none failed', async t => {
  const q = rig(t); for (const id of ids(10)) q.write(id, 'a'); q.kick(); await until(() => q.stored.length >= 3, 'the first three'); q.state.dead = true
  await until(() => !q.rows.length, 'all', 20000); assert.deepEqual(q.failed, []); assert.deepEqual(q.stored, ids(10)); assert.equal(new Set(q.stored).size, 10); assert.ok(q.arrived.some(one => one.way === 'callable'))
})

// Seen with the app's own queue against the real talky (desktop-tools/talky427, 12-25): a line lost with five on their way, and the function not reached either, made
// each of them wait on its own once it was looked up and not found — 4 s and more a message, one after another. The look-up is the wait's end: the server takes an id once.
test('#427 ② the line and the function both lost with five on their way: once they are back, the five go right behind each other', async t => {
  let reached = true; const q = rig(t, { functions: () => reached }); for (const id of ids(10)) q.write(id, 'a'); q.kick(); await until(() => q.stored.length >= 3, 'the first three'); q.state.dead = true; reached = false
  await sleep(900); assert.ok(q.rows.filter(row => row.state === 'uncertain').length >= 2, 'more than one is in doubt'); q.state.dead = false; reached = true; const back = Date.now()
  await until(() => !q.rows.length, 'all', 30000); assert.deepEqual(q.failed, []); assert.deepEqual(q.stored, ids(10)); assert.ok(Date.now() - back < 5000, `${Date.now() - back} ms`)
})

// Then each was still looked up only once the one before it was taken again, a trip and a look-up a message (iPhone the same, 12-25 #401). The five are looked up together.
test('#427 ② the five in doubt are looked up together, so what is not there goes again right behind each other, not one trip a message', async t => {
  let reached = true, looking = 0, together = 0; const q = rig(t, { trip: 60, functions: () => reached, lookup: async at => { if (!at.endsWith('/chats/a')) return; together = Math.max(together, ++looking); await sleep(20); looking-- } })
  for (const id of ids(12)) q.write(id, 'a'); for (const id of ids(2, 'z')) q.write(id, 'b'); q.kick(); await until(() => q.stored.filter(id => id.startsWith('m')).length >= 3, 'the first three'); q.state.dead = true; reached = false
  await sleep(900); const doubted = q.rows.filter(row => row.state === 'uncertain' && row.chatId === 'a').length; assert.ok(doubted >= 4, `${doubted} in doubt`); q.state.dead = false; reached = true; const before = q.rounds(), at = q.arrived.length
  await until(() => !q.rows.length, 'all', 30000); assert.deepEqual(q.failed, []); assert.deepEqual(q.stored.filter(id => id.startsWith('m')), ids(12)); assert.equal(together, Math.min(5, doubted))
  assert.ok(q.arrived.slice(at).filter(one => one.id.startsWith('m') && one.after).length >= 6, 'they name the one before them'); assert.ok(q.rounds() - before <= 4, `${q.rounds() - before} trips one after another`)
})

test('#427 ③ the first message to a person makes the room: nothing goes after it until it is taken', async t => {
  const q = rig(t); q.write('m0', 'a', { peerUid: 'peer' }); for (const id of ids(4).slice(1)) q.write(id, 'a'); (q.inner as { matchesDirect?: unknown }).matchesDirect = () => true
  q.kick(); await until(() => q.arrived.length >= 1, 'the first'); await sleep(10); assert.equal(q.arrived.length, 1); await until(() => !q.rows.length, 'all'); assert.deepEqual(q.stored, ids(4)); assert.equal(q.arrived[1]!.after, undefined)
})

test('#427 eighty in a minute at most, five of them kept for what is written by hand', async t => {
  const q = rig(t, { trip: 4 }); for (let i = 0; i < 100; i++) q.write(`c${i}`, `r${i % 4}`, { forwardOperationId: 'f1' }); q.kick(); await until(() => q.stored.length >= 75, 'the first seventy-five'); await sleep(150)
  assert.equal(q.stored.length, 75); for (let i = 0; i < 7; i++) q.write(`w${i}`, 'w'); q.kick(); await until(() => q.stored.length >= 80, 'five written'); await sleep(150); assert.equal(q.stored.length, 80)
  assert.deepEqual(q.stored.slice(75), ids(5, 'w')); assert.deepEqual(q.failed, [])
})

test('#427 ② the socket says the order is kept only when registered with a server that names it, and puts `after` beside the message', () => {
  const transport = readFileSync('src/main/network/socket-transport.ts', 'utf8'), controller = readFileSync('src/main/auth/controller.ts', 'utf8')
  assert.match(transport, /inOrder\(\): object \| null \{ return this\.sendable && !this\.doubted && this\.capabilities\.includes\('send-after'\) \? this\.socket : null \}/)
  assert.match(transport, /'sendMessage', after \? \{ \.\.\.wire, after \} : wire, signal/)
  assert.match(controller, /inOrder: \(\) => owner\.transport\.inOrder\(\),/); assert.match(controller, /get inOrder\(\) \{ return isCurrentSender\(\) && owner\.transport\.inOrder\(\) !== null \}/)
})
