import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { mock, test } from 'node:test'
import { SocketMessageTransport } from '../../src/main/network/socket-transport'
import { ProtocolFailure, SocketUnanswered } from '../../src/main/network/contracts'
import { MorseCallableFailure } from '../../src/main/network/morse-callable'
import { sendWithFallback, type CallablePath } from '../../src/main/messaging/send-fallback'
import type { TextSendWire } from '../../src/shared/model'

// Backlog #418 (review 12-20 06:0x, 07:5x): a line that died without a word kept a message for the whole 15 s its answer is given. tdesktop
// starts a timer as it sends (onSentSome, session_private.cpp:1140) that anything received ends (:1163); run out, the connection is dropped and
// made again at once and the next wait is twice as long, up to 64 s (waitReceivedFailed :1218-1240). Its first wait is 4 s; a line of ours whose
// answers take 5 to 8 s is alive, and cutting it at 4 loses it (measured over a relay by iOS and here), so the connection is given 12 s
// (Telegram-iOS, MTTcpConnection.m:677), and at 4 s of silence only the message goes on, by the callable, under its own id.
const wire = (id: string): TextSendWire => ({ id, chatId: 'chat1', senderId: 'me', type: 'text', text: '1', isSilent: false, isEncrypted: false, protocolVersion: 3 })
const answer = (id: string) => ({ ok: true, persistedByServer: true, serverOwnedMessage: true, id, chatId: 'chat1', senderId: 'me', createdAt: 1700000000000, alreadyExisted: false })
class Engine extends EventEmitter { transport = { name: 'websocket', writable: true }; _hasPingExpired = (): boolean => false }
class FakeSocket extends EventEmitter {
  connected = false; closed = 0; sendBuffer: unknown[] = []; io = { engine: new Engine(), on: () => {} }
  pending: { event: string; payload: { id?: string }; resolve(value: unknown): void; reject(error: Error): void }[] = []
  connect(): this { return this }
  // As socket.io-client: a closing socket ends every request that has no answer (_clearAcks).
  disconnect(): this { this.closed++; this.connected = false; for (const item of this.pending.splice(0)) item.reject(new Error('socket has been disconnected')); return this }
  get volatile(): this { return this }
  timeout(ms: number): { emitWithAck(event: string, payload: { id?: string }): Promise<unknown> } {
    return { emitWithAck: (event, payload) => new Promise((resolve, reject) => { const timer = setTimeout(() => reject(new Error('operation has timed out')), ms); this.pending.push({ event, payload, resolve: value => { clearTimeout(timer); resolve(value) }, reject: error => { clearTimeout(timer); reject(error) } }) }) }
  }
  override emit(event: string | symbol, ...args: unknown[]): boolean { return event === 'register' ? true : super.emit(event, ...args) }
  hears(type = 'ping'): void { this.io.engine.emit('packet', { type }) }
  answers(body: unknown): void { this.hears('message'); this.pending.shift()!.resolve(body) }
}
const settle = async (): Promise<void> => { for (let i = 0; i < 12; i++) await Promise.resolve() }
async function line() {
  const sockets: FakeSocket[] = [], steps: string[] = []
  const open = (() => { const socket = new FakeSocket(); sockets.push(socket); return socket }) as unknown as ConstructorParameters<typeof SocketMessageTransport>[2]
  const transport = new SocketMessageTransport('test', { state: () => {}, message: () => {}, needsReconciliation: () => {}, step: (step, detail) => { steps.push(`${step} ${detail ?? ''}`.trim()) } }, open)
  transport.connect({ uid: 'me', sessionId: 's1', idToken: async () => 'a.b.c' })
  const register = async (): Promise<FakeSocket> => { const socket = sockets.at(-1)!; socket.connected = true; socket.emit('connect'); await settle()
    socket.emit('registered', { ok: true, uid: 'me', clientProtocolVersion: 2, capabilities: ['durable-message-ack', 'session-bound-registration', 'message-reactions'] }); return socket }
  await register(); return { transport, sockets, steps, register }
}
const ended = (work: Promise<unknown>): { value: unknown } => { const box: { value: unknown } = { value: 'waiting' }; void work.then(value => { box.value = value }, error => { box.value = error }); return box }
const timers = async (body: () => Promise<void>): Promise<void> => { mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_700_000_000_000 }); try { await body() } finally { mock.timers.reset() } }
const signal = (): AbortSignal => new AbortController().signal

test('nothing heard for 12 s after a message went: the connection is made again at once, and the message is given back as one whose socket closed', () => timers(async () => {
  const { transport, sockets, steps } = await line(), first = sockets[0]!, sent = ended(transport.send(wire('m1'), signal()))
  mock.timers.tick(11999); await settle(); assert.equal(sent.value, 'waiting'); assert.equal(sockets.length, 1)
  mock.timers.tick(1); await settle()
  assert.ok(sent.value instanceof SocketUnanswered && sent.value.reason === 'disconnected'); assert.equal(first.closed, 1); assert.equal(sockets.length, 2, 'made again, not after a rest'); assert.deepEqual(steps.filter(step => step.startsWith('quiet')), ['quiet 12000'])
  transport.stop()
}))

test('anything heard ends the wait — a ping, another\'s message, the answer; and nothing is watched while nothing waits', () => timers(async () => {
  const { transport, sockets } = await line(), socket = sockets[0]!
  mock.timers.tick(60000); await settle(); assert.equal(sockets.length, 1, 'a line with nothing asked may be silent')
  const slow = ended(transport.send(wire('m1'), signal())); mock.timers.tick(8000); socket.hears('ping'); mock.timers.tick(6000); await settle()
  assert.equal(slow.value, 'waiting', 'a slow server on a living line keeps its 15 s'); socket.answers(answer('m1')); await settle(); assert.equal((slow.value as { id: string }).id, 'm1')
  mock.timers.tick(60000); await settle(); assert.equal(sockets.length, 1); transport.stop()
}))

test('a line that answers in 5 or in 8 s is alive: it is never cut, message after message', () => timers(async () => {
  for (const late of [5000, 8000, 11000]) {
    const { transport, sockets } = await line()
    for (const id of ['m1', 'm2', 'm3']) { const sent = ended(transport.send(wire(id), signal())); mock.timers.tick(late); await settle(); sockets[0]!.answers(answer(id)); await settle(); assert.equal((sent.value as { id: string }).id, id) }
    mock.timers.tick(30000); await settle(); assert.equal(sockets.length, 1, `${late}`); transport.stop()
  }
}))

test('a dead line is not cut again and again: each time twice as long, past the 15 s of the answer — and 12 s again once answers come quickly', () => timers(async () => {
  const { transport, sockets, steps, register } = await line()
  const one = ended(transport.send(wire('m1'), signal())); mock.timers.tick(12000); await settle(); assert.ok(one.value instanceof SocketUnanswered); await register()
  const two = ended(transport.send(wire('m2'), signal())), open = sockets.length; mock.timers.tick(15000); await settle()
  assert.ok(two.value instanceof SocketUnanswered && two.value.reason === 'ack-timeout', 'the answer\'s own time is up first'); assert.equal(sockets.length, open)
  mock.timers.tick(9000); await settle(); assert.equal(sockets.length, open + 1, 'still nothing heard: the next message finds a new line'); await register()
  assert.deepEqual(steps.filter(step => step.startsWith('quiet')), ['quiet 12000', 'quiet 24000'])
  const quick = transport.send(wire('m4'), signal()); await settle(); mock.timers.tick(700); sockets.at(-1)!.answers(answer('m4')); await quick
  const again = ended(transport.send(wire('m5'), signal())); mock.timers.tick(12000); await settle(); assert.ok(again.value instanceof SocketUnanswered, 'a quick answer brings 12 s back'); transport.stop()
}))

test('a reaction and a read are watched the same; a stopped or signed-out connection is not made again by the watch', () => timers(async () => {
  let { transport, sockets } = await line()
  const reaction = ended(transport.setReaction({ clientRevision: 'r1' }, signal())); mock.timers.tick(12000); await settle(); assert.ok(reaction.value instanceof SocketUnanswered); assert.equal(sockets.length, 2); transport.stop()
  ;({ transport, sockets } = await line()); const read = ended(transport.markRead('chat1', 'me', { seconds: 1, nanoseconds: 0, id: 'm9' }, signal())); mock.timers.tick(12000); await settle(); assert.ok(read.value instanceof SocketUnanswered); assert.equal(sockets.length, 2); transport.stop()
  ;({ transport, sockets } = await line()); void ended(transport.send(wire('m1'), signal())); transport.stop(); mock.timers.tick(60000); await settle(); assert.equal(sockets.length, 1)
}))

test('a request its caller gave up is not waited for', () => timers(async () => {
  const { transport, sockets } = await line(), stop = new AbortController(), sent = ended(transport.send(wire('m1'), stop.signal))
  mock.timers.tick(1000); stop.abort(); await settle(); assert.notEqual(sent.value, 'waiting'); mock.timers.tick(60000); await settle(); assert.equal(sockets.length, 1); transport.stop()
}))

// The message itself does not wait for that: 4 s without a word and it goes by the callable too, under its own id, the connection left as it is.
// Whichever answers first is the answer; the server takes one id once.
const way = (transport: SocketMessageTransport) => ({ whenSendable: (ms: number, stop: AbortSignal) => transport.whenSendable(ms, stop), notSendableSince: () => transport.notSendableSince(), quiet: (stop: AbortSignal) => (transport as unknown as { quiet(stop: AbortSignal): Promise<void> }).quiet(stop), silent: () => (transport as unknown as { silent(): boolean }).silent(),
  send: (body: Parameters<SocketMessageTransport['send']>[0], stop: AbortSignal) => transport.send(body, stop), markRead: async () => { throw new Error('unused') } })
const online = { online: true, onlineSince: 0, whenOnline: async () => {} }
test('4 s without a word: the message goes by the callable under the same id, once, and the connection stays', () => timers(async () => {
  const { transport, sockets } = await line(), calls: Record<string, unknown>[] = [], notes: string[] = []
  const callable: CallablePath = async (_name, data) => { calls.push(data); return { ...answer(String(data.id)) } }
  const sent = ended(sendWithFallback(wire('m1'), signal(), way(transport), callable, note => { notes.push(note) }, online))
  await settle(); mock.timers.tick(3999); await settle(); assert.equal(calls.length, 0); mock.timers.tick(1); await settle(); await settle()
  assert.equal((sent.value as { id: string }).id, 'm1'); assert.deepEqual(calls, [{ ...wire('m1'), fallbackReason: 'ack-timeout' }]); assert.deepEqual(notes, ['send socket-quiet']); assert.equal(sockets.length, 1)
  // The line still has not said a word: the next message does not wait on it at all; heard again, it carries the one after.
  const next = ended(sendWithFallback(wire('m2'), signal(), way(transport), callable, undefined, online)); await settle(); await settle()
  assert.equal((next.value as { id: string }).id, 'm2'); assert.equal(calls.length, 2); assert.equal(sockets[0]!.pending.length, 1, 'm2 was not put on the silent line')
  sockets[0]!.answers(answer('m1')); await settle(); const third = ended(sendWithFallback(wire('m3'), signal(), way(transport), callable, undefined, online)); await settle(); sockets[0]!.answers(answer('m3')); await settle()
  assert.equal((third.value as { id: string }).id, 'm3'); assert.equal(calls.length, 2); mock.timers.tick(60000); await settle(); assert.equal(sockets.length, 1); transport.stop()
}))

test('the socket\'s answer that comes first is the answer; a callable that fails leaves the socket its time; both gone, it is not known', () => timers(async () => {
  const { transport, sockets } = await line(); let refuse!: (error: unknown) => void
  const slow: CallablePath = () => new Promise((_, reject) => { refuse = reject })
  const sent = ended(sendWithFallback(wire('m1'), signal(), way(transport), slow, undefined, online)); await settle(); mock.timers.tick(5000); await settle(); assert.equal(sent.value, 'waiting')
  sockets[0]!.answers(answer('m1')); await settle(); await settle(); assert.equal((sent.value as { id: string }).id, 'm1')
  const two = ended(sendWithFallback(wire('m2'), signal(), way(transport), slow, undefined, online)); await settle(); mock.timers.tick(4500); await settle(); refuse(new MorseCallableFailure('unknown', 'DEADLINE_EXCEEDED')); await settle(); assert.equal(two.value, 'waiting')
  sockets[0]!.answers(answer('m2')); await settle(); await settle(); assert.equal((two.value as { id: string }).id, 'm2')
  const three = ended(sendWithFallback(wire('m3'), signal(), way(transport), slow, undefined, online)); await settle(); mock.timers.tick(4500); await settle(); refuse(new MorseCallableFailure('unknown', 'DEADLINE_EXCEEDED')); mock.timers.tick(7500); await settle(); await settle()
  assert.ok(three.value instanceof ProtocolFailure); transport.stop()
}))

test('a reaction is not put on a silent line, and one already out never goes both ways: the server keeps only the last revision', () => timers(async () => {
  const controller = readFileSync('src/main/auth/controller.ts', 'utf8'), api = readFileSync('src/main/network/message-reaction-api.ts', 'utf8')
  assert.match(controller, /get reactions\(\) \{ return isCurrentSender\(\) && owner\.transport\.reactionsReady && !owner\.transport\.silent\(\) \}/)
  assert.match(controller, /quiet: signal => owner\.transport\.quiet\(signal\),\n\s+silent: \(\) => owner\.transport\.silent\(\),/); assert.doesNotMatch(api, /quiet/)
  const { transport, sockets } = await line(), out = ended(transport.setReaction({ clientRevision: 'r1' }, signal()))
  mock.timers.tick(11999); await settle(); assert.equal(out.value, 'waiting'); mock.timers.tick(1); await settle(); assert.ok(out.value instanceof SocketUnanswered); assert.equal(sockets[0]!.closed, 1, 'its line is closed before the callable is asked'); transport.stop()
}))
