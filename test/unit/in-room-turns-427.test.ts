import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mock, test } from 'node:test'
import { SocketMessageTransport } from '../../src/main/network/socket-transport'
import { FloodWaited, NotEmitted, ProtocolFailure, ServerRejection, SocketUnanswered } from '../../src/main/network/contracts'
import { MorseCallableFailure } from '../../src/main/network/morse-callable'
import * as fallback from '../../src/main/messaging/send-fallback'
import type { TextSendWire } from '../../src/shared/model'

// #427 in one room, step 1 (reports/desktop/2026-12-20-427-in-room-design.md «먼저 고칠 것» 1 · 2, review 12-20 15:5x): several requests of one line may be
// waiting at once. (1) An answer to one of them ended the watch for the others, so a line that died after it kept them their whole 15 s: the
// wait is counted anew from each answer while another is still waited for. (2) A silent line hands every waiting message to the callable at
// once, where nothing keeps a room's order (morse-send-fallback.js takes each on its own): of a room only the first goes, the next once it is answered.
const { sendWithFallback } = fallback
const RoomTurns = (fallback as unknown as { RoomTurns?: new () => object }).RoomTurns ?? class {}
const wire = (id: string, chatId = 'chat1'): TextSendWire => ({ id, chatId, senderId: 'me', type: 'text', text: '1', isSilent: false, isEncrypted: false, protocolVersion: 3 })
const answer = (id: string, chatId = 'chat1') => ({ ok: true, persistedByServer: true, serverOwnedMessage: true, id, chatId, senderId: 'me', createdAt: 1700000000000, alreadyExisted: false })
class Engine extends EventEmitter { transport = { name: 'websocket', writable: true }; _hasPingExpired = (): boolean => false }
class FakeSocket extends EventEmitter {
  connected = false; closed = 0; io = { engine: new Engine(), on: () => {} }
  pending: { payload: { id?: string }; resolve(value: unknown): void; reject(error: Error): void }[] = []
  connect(): this { return this }
  disconnect(): this { this.closed++; this.connected = false; for (const item of this.pending.splice(0)) item.reject(new Error('socket has been disconnected')); return this }
  get volatile(): this { return this }
  timeout(ms: number): { emitWithAck(event: string, payload: { id?: string }): Promise<unknown> } {
    return { emitWithAck: (_event, payload) => new Promise((resolve, reject) => { const timer = setTimeout(() => reject(new Error('operation has timed out')), ms)
      this.pending.push({ payload, resolve: value => { clearTimeout(timer); resolve(value) }, reject: error => { clearTimeout(timer); reject(error) } }) }) }
  }
  override emit(event: string | symbol, ...args: unknown[]): boolean { return event === 'register' ? true : super.emit(event, ...args) }
  answers(...ids: string[]): void { for (const id of ids) { this.io.engine.emit('packet', { type: 'message' }); const at = this.pending.findIndex(item => item.payload.id === id); this.pending.splice(at, 1)[0]!.resolve(answer(id)) } }
}
const settle = async (): Promise<void> => { for (let i = 0; i < 40; i++) await Promise.resolve() }
async function line() {
  const sockets: FakeSocket[] = []
  const open = (() => { const socket = new FakeSocket(); sockets.push(socket); return socket }) as unknown as ConstructorParameters<typeof SocketMessageTransport>[2]
  const transport = new SocketMessageTransport('test', { state: () => {}, message: () => {}, needsReconciliation: () => {}, step: () => {} }, open)
  transport.connect({ uid: 'me', sessionId: 's1', idToken: async () => 'a.b.c' })
  const socket = sockets[0]!; socket.connected = true; socket.emit('connect'); await settle()
  socket.emit('registered', { ok: true, uid: 'me', clientProtocolVersion: 2, capabilities: ['durable-message-ack', 'session-bound-registration', 'send-after'] })
  return { transport, sockets }
}
const ended = (work: Promise<unknown>): { value: unknown } => { const box: { value: unknown } = { value: 'waiting' }; void work.then(value => { box.value = value }, error => { box.value = error }); return box }
const timers = async (body: () => Promise<void>): Promise<void> => { mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_700_000_000_000 }); try { await body() } finally { mock.timers.reset() } }
const signal = (): AbortSignal => new AbortController().signal
const online = { online: true, onlineSince: 0, whenOnline: async () => {} }
const way = (transport: SocketMessageTransport) => ({ whenSendable: (ms: number, stop: AbortSignal) => transport.whenSendable(ms, stop), notSendableSince: () => transport.notSendableSince(),
  quiet: (stop: AbortSignal) => transport.quiet(stop), silent: () => transport.silent(), inOrder: () => transport.inOrder(), send: (body: Parameters<SocketMessageTransport['send']>[0], stop: AbortSignal, after?: string) => transport.send(body, stop, after),
  markRead: async () => { throw new Error('unused') }, turns: new RoomTurns() as never })
// The callable, answered by the test.
function callables() {
  const asked: { id: string; take(): void; fail(error: unknown): void }[] = []
  const callable: fallback.CallablePath = (_name, data) => new Promise((resolve, reject) => { const id = String(data.id); asked.push({ id, take: () => resolve(answer(id, String(data.chatId))), fail: reject }) })
  return { asked, callable, ids: () => asked.map(item => item.id) }
}

test('#427 ① the line dies after the first of three answers: the other two are in doubt 4 s and cut 12 s after that answer, not at their own 15 s', () => timers(async () => {
  const { transport, sockets } = await line(), [a, b, c] = ['m1', 'm2', 'm3'].map(id => ended(transport.send(wire(id), signal())))
  mock.timers.tick(700); sockets[0]!.answers('m1'); await settle(); assert.equal((a!.value as { id: string }).id, 'm1')
  mock.timers.tick(3999); await settle(); assert.equal(transport.silent(), false); mock.timers.tick(1); assert.equal(transport.silent(), true)
  mock.timers.tick(7999); await settle(); assert.equal(sockets.length, 1); mock.timers.tick(1); await settle()
  assert.equal(sockets.length, 2); for (const left of [b!, c!]) assert.ok(left.value instanceof SocketUnanswered && left.value.reason === 'disconnected')
  transport.stop()
}))

test('#427 ① every one answered, in one go too: nothing is watched any more', () => timers(async () => {
  const { transport, sockets } = await line(), sent = ['m1', 'm2', 'm3'].map(id => ended(transport.send(wire(id), signal())))
  mock.timers.tick(700); sockets[0]!.answers('m1', 'm2', 'm3'); await settle(); for (const one of sent) assert.notEqual(one.value, 'waiting')
  mock.timers.tick(60000); await settle(); assert.equal(transport.silent(), false); assert.equal(sockets.length, 1); transport.stop()
}))

test('#427 ① a silent line: of one room the first goes by the callable and the next after its answer; another room beside it', () => timers(async () => {
  const { transport } = await line(), path = way(transport), { asked, callable, ids } = callables()
  const sent = [wire('m1'), wire('m2'), wire('m3'), wire('x1', 'chat2')].map(one => ended(sendWithFallback(one, signal(), path, callable, undefined, online)))
  await settle(); mock.timers.tick(4000); await settle(); assert.deepEqual(ids(), ['m1', 'x1'])
  asked[0]!.take(); await settle(); assert.deepEqual(ids(), ['m1', 'x1', 'm2']); asked[2]!.take(); await settle(); assert.deepEqual(ids(), ['m1', 'x1', 'm2', 'm3'])
  asked[3]!.take(); await settle(); assert.deepEqual(sent.slice(0, 3).map(one => (one.value as { id: string }).id), ['m1', 'm2', 'm3']); transport.stop()
}))

test('#427 ① one the socket answered while it waited its turn is not asked for by the callable as well', () => timers(async () => {
  const { transport, sockets } = await line(), path = way(transport), { asked, callable, ids } = callables()
  const [, second] = [wire('m1'), wire('m2')].map(one => ended(sendWithFallback(one, signal(), path, callable, undefined, online)))
  await settle(); mock.timers.tick(4000); await settle(); assert.deepEqual(ids(), ['m1'])
  sockets[0]!.answers('m1', 'm2'); await settle(); assert.equal((second!.value as { id: string }).id, 'm2'); asked[0]!.take(); await settle(); assert.deepEqual(ids(), ['m1']); transport.stop()
}))

test('#427 ① the first refused for good stands alone: the next goes; one whose end is not known holds the room, and the next says it did not go', () => timers(async () => {
  const notReady = { whenSendable: async () => false, send: async () => { throw new Error('unused') }, markRead: async () => { throw new Error('unused') } }
  const start = async () => { const { asked, callable, ids } = callables(), path = { ...notReady, turns: new RoomTurns() as never }
    const sent = [wire('m1'), wire('m2')].map(one => ended(sendWithFallback(one, signal(), path, callable, undefined, online))); await settle(); assert.deepEqual(ids(), ['m1']); return { asked, ids, sent } }
  const refused = await start(); refused.asked[0]!.fail(new ServerRejection('BLOCKED')); await settle(); assert.deepEqual(refused.ids(), ['m1', 'm2'])
  for (const error of [new MorseCallableFailure('unknown', 'DEADLINE_EXCEEDED'), new MorseCallableFailure('not-sent', 'UNAVAILABLE'), new ServerRejection('SUSPENDED'), new ServerRejection('PERSIST_FAILED'), new FloodWaited('', 3000)]) {
    const held = await start(); held.asked[0]!.fail(error); await settle(); assert.deepEqual(held.ids(), ['m1'], String(error)); assert.ok(held.sent[1]!.value instanceof NotEmitted) }
  // On the silent line as well, its own end is not known: it is looked up, not sent past the first.
  const { transport } = await line(), { asked, callable, ids } = callables(), path = way(transport)
  const sent = [wire('m1'), wire('m2')].map(one => ended(sendWithFallback(one, signal(), path, callable, undefined, online))); await settle(); mock.timers.tick(4000); await settle()
  asked[0]!.fail(new MorseCallableFailure('unknown', 'DEADLINE_EXCEEDED')); mock.timers.tick(8000); await settle(); assert.deepEqual(ids(), ['m1'])
  for (const one of sent) assert.ok(one.value instanceof ProtocolFailure && !(one.value instanceof NotEmitted)); transport.stop()
}))
