import assert from 'node:assert/strict'
import { EventEmitter, once } from 'node:events'
import { readFileSync } from 'node:fs'
import { createServer, type AddressInfo, type Socket as TCPSocket } from 'node:net'
import { test } from 'node:test'
import { io } from 'socket.io-client'
import { reachability } from '../../src/main/network/reachability'
import { SocketMessageTransport } from '../../src/main/network/socket-transport'
import { LineRate } from '../../src/main/platform/line-rate'

// Backlog 400 (the user 12-18: messages sent from the Mac arrive seconds late). Every «the network is back» — a Firestore
// channel answering, a request, another account's socket registering — threw away the socket's attempt while it was being
// opened and began another: 208 times in connection-check.log, 196 of them Firestore's, 98 within 50 ms of the one before,
// while a connection takes 0.8–3.2 s to be made. tdesktop restarts a session only on the system's own word
// (mtp_instance.cpp:335-338 availableChanges → restart) and otherwise leaves an attempt being opened alone until its own
// timer (session_private.cpp:1015-1117 connectToServer, :1242 waitConnectedFailed); what is cut short is the wait between
// attempts (:1009 restartNow). Here a real Socket.IO client meets a local server that holds or drops what connects.
type Opener = ConstructorParameters<typeof SocketMessageTransport>[2]
const credentials = { uid: 'u1', sessionId: 's1', idToken: async () => 'a.b.c' }
const pause = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms))
async function until(done: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 500 && !done(); i++) await pause(10)
  assert.ok(done(), what)
}
async function rig(drop: (nth: number) => boolean, reconnectionDelay: number) {
  const held = new Set<TCPSocket>(), steps: string[] = []
  let connections = 0, opened = 0
  const server = createServer(socket => {
    connections++; socket.on('error', () => {}); socket.resume()
    if (drop(connections)) { socket.destroy(); return }
    held.add(socket); socket.on('close', () => held.delete(socket))
  })
  server.listen(0, '127.0.0.1'); await once(server, 'listening')
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const open = ((_url: string, options: object) => { opened++; return io(url, { ...options, reconnectionDelay, reconnectionDelayMax: reconnectionDelay, randomizationFactor: 0, forceNew: true }) }) as unknown as Opener
  const transport = new SocketMessageTransport('test', { state: () => {}, message: () => {}, needsReconciliation: () => {}, step: step => steps.push(step) }, open)
  return { transport, steps, get connections() { return connections }, get opened() { return opened }, get held() { return held.size },
    async end() { transport.stop(); for (const socket of held) socket.destroy(); server.close(); await once(server, 'close') } }
}

test('#400 an attempt being opened is let finish: twenty returns of Firestore, HTTPS and a socket begin no other', async () => {
  const r = await rig(() => false, 60000)
  try {
    r.transport.connect(credentials)
    await until(() => r.connections === 1, 'the first attempt is open')
    for (let i = 0; i < 20; i++) { reachability.lost(); reachability.reached('firestore'); reachability.lost(); reachability.reached('https'); reachability.returned('socket') }
    await pause(80)
    assert.equal(r.opened, 1); assert.equal(r.connections, 1); assert.equal(r.held, 1, 'the same attempt still stands')
    assert.ok(!r.steps.includes('restart-now'))
  } finally { await r.end() }
})

test('#400 resting between attempts, a return begins the next one now — one, however many returns come together', async () => {
  const r = await rig(nth => nth === 1, 60000)
  try {
    r.transport.connect(credentials)
    await until(() => r.steps.includes('connect-error'), 'the first attempt was dropped')
    assert.equal(r.opened, 1)
    reachability.returned('socket'); reachability.lost(); reachability.reached('firestore'); reachability.lost(); reachability.reached('https')
    await until(() => r.connections === 2, 'the next attempt did not wait its minute')
    await pause(80)
    assert.equal(r.opened, 2); assert.equal(r.connections, 2); assert.equal(r.held, 1)
    assert.equal(r.steps.filter(step => step === 'restart-now').length, 1)
  } finally { await r.end() }
})

test('#400 an attempt Socket.IO began by itself after a rest is let finish too', async () => {
  const r = await rig(nth => nth === 1, 20)
  try {
    r.transport.connect(credentials)
    await until(() => r.connections === 2, 'Socket.IO tried again by itself')
    for (let i = 0; i < 5; i++) { reachability.lost(); reachability.reached('firestore') }
    await pause(80)
    assert.equal(r.opened, 1); assert.equal(r.connections, 2); assert.equal(r.held, 1)
  } finally { await r.end() }
})

test('#400 the system saying the network is back begins again even while opening, as tdesktop\'s availableChanges', async () => {
  const r = await rig(() => false, 60000)
  try {
    r.transport.connect(credentials)
    await until(() => r.connections === 1, 'the first attempt is open')
    reachability.returned('system')
    await until(() => r.connections === 2, 'a new attempt')
    await until(() => r.held === 1, 'the old one was let go')
    assert.equal(r.opened, 2)
  } finally { await r.end() }
})

// A stand-in with the manager's two calls the transport uses.
class FakeSocket extends EventEmitter {
  connected = false
  sendBuffer: unknown[] = []
  limits: number[] = []
  io = Object.assign(new EventEmitter(), { engine: { transport: { name: 'websocket', writable: true }, once: () => {} }, timeout: (value: number) => { this.limits.push(value) } })
  connect(): this { return this }
  disconnect(): this { return this }
  override emit(event: string | symbol, ...args: unknown[]): boolean { return event === 'register' ? true : super.emit(event, ...args) }
}

test('a socket that looks registered is made again on the system\'s word, and on no other', async () => {
  const sockets: FakeSocket[] = [], transport = new SocketMessageTransport('test', { state: () => {}, message: () => {}, needsReconciliation: () => {} }, (() => { const socket = new FakeSocket(); sockets.push(socket); return socket }) as unknown as Opener)
  try {
    transport.connect(credentials); const socket = sockets[0]!; socket.connected = true; socket.emit('connect'); await pause(5)
    socket.emit('registered', { ok: true, uid: 'u1', clientProtocolVersion: 2, capabilities: ['durable-message-ack', 'session-bound-registration'] }); assert.equal(transport.ready, true)
    reachability.returned('socket'); reachability.lost(); reachability.reached('firestore'); assert.equal(sockets.length, 1); assert.equal(transport.ready, true)
    // It may have lost its network without a word: its server hears nothing for 45 s, and what is sent meanwhile waits for an answer that does not come.
    reachability.returned('system'); assert.equal(sockets.length, 2); assert.equal(transport.ready, false)
  } finally { transport.stop() }
})

test('#400 two accounts: one registering leaves the other\'s attempt standing', async () => {
  const first = await rig(() => false, 60000), sockets: FakeSocket[] = []
  const second = new SocketMessageTransport('test', { state: () => {}, message: () => {}, needsReconciliation: () => {} }, (() => { const socket = new FakeSocket(); sockets.push(socket); return socket }) as unknown as Opener)
  try {
    first.transport.connect(credentials)
    await until(() => first.connections === 1, 'the first account is opening')
    second.connect({ ...credentials, uid: 'u2' })
    const socket = sockets[0]!
    socket.connected = true; socket.emit('connect'); await pause(5)
    socket.emit('registered', { ok: true, uid: 'u2', clientProtocolVersion: 2, capabilities: ['durable-message-ack', 'session-bound-registration'] })
    assert.equal(second.ready, true)
    await pause(80)
    assert.equal(first.opened, 1); assert.equal(first.held, 1)
  } finally { second.stop(); await first.end() }
})

test('#400 an attempt\'s time grows when it runs out and goes back once connected, as tdesktop\'s _waitForConnected', () => {
  const sockets: FakeSocket[] = [], limits: number[] = []
  const open = ((_url: string, options: { timeout: number }) => { limits.push(options.timeout); const socket = new FakeSocket(); sockets.push(socket); return socket }) as unknown as Opener
  const transport = new SocketMessageTransport('test', { state: () => {}, message: () => {}, needsReconciliation: () => {} }, open)
  transport.connect(credentials)
  sockets[0]!.emit('connect_error', new Error('websocket error'))
  assert.deepEqual([limits, sockets[0]!.limits], [[5000], []], 'a refused attempt says nothing of the time')
  sockets[0]!.emit('connect_error', new Error('timeout'))
  assert.deepEqual(sockets[0]!.limits, [8000])
  reachability.returned('system')
  assert.deepEqual(limits, [5000, 8000], 'a restart keeps it (session_private.cpp restart does not reset it)')
  sockets[1]!.connected = true; sockets[1]!.emit('connect')
  assert.deepEqual(sockets[1]!.limits, [5000])
  transport.stop()
})

test('#400 connection-check.log does not stop for good: a step\'s flood is thinned by the minute and counted', () => {
  let at = 0
  const rate = new LineRate(60, () => at)
  let taken = 0
  for (let i = 0; i < 5000; i++) if (rate.take('state') !== null) taken++
  assert.equal(taken, 60)
  assert.equal(rate.take('disconnect'), 0, 'another step keeps its own lines')
  at = 60000
  assert.equal(rate.take('state'), 4940, 'the next line says how many were left out')
  assert.equal(rate.take('state'), 0)
  at = 24 * 3600000
  assert.equal(rate.take('state'), 0, 'a day later it still writes')
  const source = readFileSync('src/main/platform/connection-diagnostics.ts', 'utf8')
  assert.doesNotMatch(source, /written >= 2000/)
  assert.match(source, /rate\.take\(step\)/)
  assert.match(source, /size > 256 \* 1024/)
})
