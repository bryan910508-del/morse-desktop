import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mock, test } from 'node:test'
import { ProtocolFailure } from '../../src/main/network/contracts'
import { MorseCallableFailure } from '../../src/main/network/morse-callable'
import { SocketMessageTransport } from '../../src/main/network/socket-transport'
import { markReadWithFallback, RoomTurns, sendWithFallback, type CallablePath, type SocketPath } from '../../src/main/messaging/send-fallback'
import type { TextSendWire } from '../../src/shared/model'

// Backlog #488 (iOS e9ce8bc35, 1.0.34): a message the callable carries while the socket is away was held by that one request — thirty seconds of a network
// that had just changed — though the socket had come back. Telegram sends every request without an answer again on the next connection
// (tdesktop session_private.cpp authKeyChecked → resendAll, be80088b6:2845-2858). Here the socket that came back is that connection: the message goes on
// it too, under its own id, which the server takes once, and the first answer is the answer.
const wire = (id: string): TextSendWire => ({ id, chatId: 'chat1', senderId: 'me', type: 'text', text: '1', isSilent: false, isEncrypted: false, protocolVersion: 3 })
const answer = (id: string) => ({ ok: true, persistedByServer: true, serverOwnedMessage: true, id, chatId: 'chat1', senderId: 'me', createdAt: 1700000000000, alreadyExisted: false })
class Engine extends EventEmitter { transport = { name: 'websocket', writable: true }; _hasPingExpired = (): boolean => false }
class FakeSocket extends EventEmitter {
  connected = false; sendBuffer: unknown[] = []; io = { engine: new Engine(), on: () => {} }; registers = 0
  pending: { event: string; payload: { id?: string; messageId?: string }; resolve(value: unknown): void; reject(error: Error): void }[] = []
  went: string[] = []
  connect(): this { return this }
  drops(): void { this.connected = false; for (const item of this.pending.splice(0)) item.reject(new Error('socket has been disconnected')); super.emit('disconnect', 'transport close') }
  disconnect(): this { this.connected = false; for (const item of this.pending.splice(0)) item.reject(new Error('socket has been disconnected')); return this }
  get volatile(): this { return this }
  timeout(ms: number) {
    return { emitWithAck: (event: string, payload: { id?: string; messageId?: string }) => new Promise((resolve, reject) => {
      this.went.push(payload.id ?? payload.messageId ?? event); const timer = setTimeout(() => reject(new Error('operation has timed out')), ms)
      this.pending.push({ event, payload, resolve: value => { clearTimeout(timer); resolve(value) }, reject: error => { clearTimeout(timer); reject(error) } }) }) }
  }
  override emit(event: string | symbol, ...args: unknown[]): boolean { if (event === 'register') { this.registers++; return true } return super.emit(event, ...args) }
  answers(body: unknown): void { this.io.engine.emit('packet', { type: 'message' }); this.pending.shift()!.resolve(body) }
}
const settle = async (): Promise<void> => { for (let i = 0; i < 40; i++) await Promise.resolve() }
const pass = async (ms: number): Promise<void> => { mock.timers.tick(ms); await settle() }
const online = { online: true, onlineSince: 0, whenOnline: async () => {} }
const signal = (): AbortSignal => new AbortController().signal
const ended = (work: Promise<unknown>): { value: unknown } => { const box: { value: unknown } = { value: 'waiting' }; void work.then(value => { box.value = value }, error => { box.value = error }); return box }
const timers = async (body: () => Promise<void>): Promise<void> => { mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_700_000_000_000 }); try { await body() } finally { mock.timers.reset() } }

async function line(more: string[] = []) {
  const sockets: FakeSocket[] = []
  const open = (() => { const socket = new FakeSocket(); sockets.push(socket); return socket }) as unknown as ConstructorParameters<typeof SocketMessageTransport>[2]
  const transport = new SocketMessageTransport('test', { state: () => {}, message: () => {}, needsReconciliation: () => {} }, open)
  transport.connect({ uid: 'me', sessionId: 's1', idToken: async () => 'a.b.c' })
  const registered = async (): Promise<void> => { sockets.at(-1)!.emit('registered', { ok: true, uid: 'me', clientProtocolVersion: 2, capabilities: ['durable-message-ack', 'session-bound-registration', ...more] }); await settle() }
  const register = async (): Promise<FakeSocket> => { const socket = sockets.at(-1)!; socket.connected = true; socket.emit('connect'); await settle(); await registered(); return socket }
  await register()
  const late = transport as unknown as { again?(stop: AbortSignal): Promise<boolean> }
  const path: SocketPath = { turns: new RoomTurns(), whenSendable: (ms, stop) => transport.whenSendable(ms, stop), notSendableSince: () => transport.notSendableSince(), quiet: stop => transport.quiet(stop), silent: () => transport.silent(),
    inOrder: () => transport.inOrder(), send: (body, stop, after) => transport.send(body, stop, after), markRead: (chatId, target, stop) => transport.markRead(chatId, 'me', target, stop), ...{ again: (stop: AbortSignal) => late.again?.(stop) ?? new Promise<boolean>(() => {}) } }
  // A callable whose request hangs until the test ends it.
  const asked: { id: string; take(): void; fail(error: unknown): void }[] = []
  const callable: CallablePath = (_name, data) => new Promise((resolve, reject) => { const id = String(data.id ?? data.messageId); asked.push({ id, take: () => resolve(answer(id)), fail: reject }) })
  const send = (id: string): { value: unknown } => ended(sendWithFallback(wire(id), signal(), path, callable, undefined, online))
  return { transport, sockets, register, registered, path, callable, asked, send }
}
const idOf = (box: { value: unknown }): unknown => (box.value as { id?: string }).id

test('#488 the socket was away and the callable hangs: when the socket is back the message goes on it at once, and its answer is the answer', () => timers(async () => {
  const q = await line(); q.sockets[0]!.drops(); const sent = q.send('m1')
  await pass(5000); assert.deepEqual(q.asked.map(one => one.id), ['m1']); await pass(2000); assert.equal(sent.value, 'waiting')
  const socket = await q.register(); assert.deepEqual(socket.went, ['m1'], 'put on the socket that came back')
  socket.answers(answer('m1')); await settle(); assert.equal(idOf(sent), 'm1')
  q.asked[0]!.take(); await settle(); assert.equal(idOf(sent), 'm1'); assert.deepEqual(socket.went, ['m1']); q.transport.stop()
}))

test('#488 one that was on its way when the socket closed, and one on a line that fell silent, go again on the next connection too', () => timers(async () => {
  const q = await line(), first = q.send('m1'); await settle(); assert.deepEqual(q.sockets[0]!.went, ['m1'])
  q.sockets[0]!.drops(); await settle(); assert.deepEqual(q.asked.map(one => one.id), ['m1'])
  let socket = await q.register(); assert.deepEqual(socket.went, ['m1', 'm1']); socket.answers(answer('m1')); await settle(); assert.equal(idOf(first), 'm1')
  const quiet = q.send('m2'); await settle(); await pass(4000); assert.deepEqual(q.asked.map(one => one.id), ['m1', 'm2']); const before = q.sockets.length
  await pass(3000); assert.equal(q.sockets.length, before, 'the silent line is not asked twice'); assert.equal(q.sockets.at(-1)!.went.filter(id => id === 'm2').length, 1)
  await pass(5000); assert.equal(q.sockets.length, before + 1); assert.equal(quiet.value, 'waiting')
  socket = await q.register(); assert.deepEqual(socket.went, ['m2']); socket.answers(answer('m2')); await settle(); assert.equal(idOf(quiet), 'm2'); q.transport.stop()
}))

test('#488 one the callable took is not put on the socket after; one the callable gave up ends at once, as before, and waits for no socket', () => timers(async () => {
  const q = await line(); q.sockets[0]!.drops(); const taken = q.send('m1'); await pass(5000); q.asked[0]!.take(); await settle(); assert.equal(idOf(taken), 'm1')
  const lost = q.send('m2'); await settle(); await pass(1); q.asked[1]!.fail(new MorseCallableFailure('unknown', 'DEADLINE_EXCEEDED')); await settle(); assert.ok(lost.value instanceof ProtocolFailure)
  const socket = await q.register(); assert.deepEqual(socket.went, []); q.transport.stop()
}))

test('#488 two of one room: in their order on the socket that came back, once each, and the callable is not asked for the second as well', () => timers(async () => {
  const q = await line(); q.sockets[0]!.drops(); const one = q.send('m1'), two = q.send('m2'); await pass(5000); assert.deepEqual(q.asked.map(item => item.id), ['m1'])
  const socket = await q.register(); assert.deepEqual(socket.went, ['m1'], 'the second waits for the first where the server keeps no order')
  socket.answers(answer('m1')); await settle(); assert.equal(idOf(one), 'm1'); assert.deepEqual(socket.went, ['m1', 'm2'])
  socket.answers(answer('m2')); await settle(); assert.equal(idOf(two), 'm2'); assert.deepEqual(q.asked.map(item => item.id), ['m1']); q.transport.stop()
}))

test('#488 where the server keeps the order the second goes right behind the first, naming it', () => timers(async () => {
  const q = await line(['send-after']); q.sockets[0]!.drops(); const one = q.send('m1'), two = q.send('m2'); await pass(5000)
  const socket = await q.register(); assert.deepEqual(socket.went, ['m1', 'm2']); assert.deepEqual(socket.pending.map(item => (item.payload as { after?: string }).after), [undefined, 'm1'])
  socket.answers(answer('m1')); socket.answers(answer('m2')); await settle(); assert.deepEqual([idOf(one), idOf(two)], ['m1', 'm2']); assert.deepEqual(q.asked.map(item => item.id), ['m1']); q.transport.stop()
}))

test('#488 a read the callable holds goes again the same way', () => timers(async () => {
  const q = await line(); q.sockets[0]!.drops(); const target = { seconds: 1, nanoseconds: 0, id: 'm9' }
  void ended(markReadWithFallback('chat1', 'me', target, signal(), q.path, q.callable, undefined, online)); await pass(5000); assert.equal(q.asked.length, 1)
  const socket = await q.register(); assert.equal(socket.went.length, 1); q.transport.stop()
}))

test('a message written while the registration is being renewed goes as soon as it is renewed, not five seconds later', () => timers(async () => {
  const q = await line(), socket = q.sockets[0]!; await pass(50 * 60000); assert.equal(socket.registers, 2, 'being renewed')
  const sent = q.send('m1'); await pass(300); assert.deepEqual(socket.went, []); await q.registered(); assert.deepEqual(socket.went, ['m1'])
  socket.answers(answer('m1')); await settle(); assert.equal(idOf(sent), 'm1'); assert.equal(q.asked.length, 0); q.transport.stop()
}))
