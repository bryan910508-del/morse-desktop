import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { createServer, type AddressInfo, type Socket } from 'node:net'
import { test } from 'node:test'
import { credentials, makeGenericClientConstructor, type Client, type ClientDuplexStream } from '@grpc/grpc-js'
import { closingSsl, watchedConnector } from '../../src/main/network/given-up-lines'

// #1175: a connection given up while its handshake is under way is closed, and one that nobody answers is not held for ever.
const same = (value: Buffer): Buffer => value
const Service = makeGenericClientConstructor({ listen: { path: '/x/listen', requestStream: true, responseStream: true, requestSerialize: same, requestDeserialize: same, responseSerialize: same, responseDeserialize: same } }, 'x')
const until = async (done: () => boolean, ms = 5000): Promise<boolean> => { const end = Date.now() + ms; while (!done() && Date.now() < end) await new Promise(resolve => setTimeout(resolve, 10)); return done() }
// Takes every connection and answers nothing, as a VPN's own end does while its line is dead.
async function silent(run: (port: number, open: Set<Socket>, taken: () => number) => Promise<void>): Promise<void> {
  const open = new Set<Socket>(); let taken = 0
  const server = createServer(socket => { taken++; open.add(socket); socket.on('close', () => open.delete(socket)); socket.on('error', () => {}); socket.resume() })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  try { await run((server.address() as AddressInfo).port, open, () => taken) } finally { for (const socket of open) socket.destroy(); server.close() }
}
function listen(port: number, ssl: ReturnType<typeof credentials.createSsl>): { stop(): void } {
  const client = new Service(`127.0.0.1:${port}`, ssl, {}) as Client & { listen(): ClientDuplexStream<Buffer, Buffer> }, stream = client.listen()
  stream.on('error', () => {})
  return { stop: () => { stream.cancel(); client.close() } }
}

test('ten connections given up in their handshake: none is left', () => silent(async (port, open, taken) => {
  const made = Array.from({ length: 10 }, () => listen(port, closingSsl()))
  assert.ok(await until(() => taken() === 10)); assert.equal(open.size, 10)
  for (const one of made) one.stop()
  assert.ok(await until(() => open.size === 0, 15000), `${open.size} left open`)
}))
test('nobody answers the handshake: the connection ends in time and another is tried, one at a time', () => silent(async (port, open, taken) => {
  const one = listen(port, closingSsl(150))
  assert.ok(await until(() => taken() >= 2, 8000), 'tried again'); assert.ok(open.size <= 1, `${open.size} at once`); one.stop()
  assert.ok(await until(() => open.size === 0, 15000))
}))

function inner() {
  const waiting: { answer(result: unknown): void; fail(error: Error): void }[] = []; let ended = 0
  return { waiting, ended: () => ended, connector: { connect: () => new Promise((answer, fail) => { waiting.push({ answer: answer as never, fail }) }), waitForReady: async () => {}, getCallCredentials: () => 'mine', destroy: () => { ended++ } } as never }
}
const socket = () => Object.assign(new EventEmitter(), { gone: 0, destroy() { this.gone++ } }) as unknown as Socket & { gone: number }
test('a handshake done in time is handed on untouched; one done after the channel was closed is closed, and nothing starts any more', async () => {
  const kept = inner(), watched = watchedConnector(kept.connector, 1000), raw = socket(), tls = { socket: socket(), secure: true }
  const first = watched.connect(raw); kept.waiting[0]!.answer(tls); assert.equal(await first, tls); assert.equal(watched.getCallCredentials(), 'mine')
  const late = socket(), lateTls = socket(), second = watched.connect(late); watched.destroy()
  await assert.rejects(second); assert.equal(late.gone, 1); assert.equal(kept.ended(), 1)
  kept.waiting[1]!.answer({ socket: lateTls, secure: true }); await new Promise(resolve => setImmediate(resolve)); assert.equal(lateTls.gone, 1)
  assert.deepEqual([raw.gone, tls.socket.gone as unknown], [0, 0], 'the one in use goes with its channel, as before')
  const after = socket(); await assert.rejects(watched.connect(after)); assert.deepEqual([after.gone, kept.waiting.length], [1, 2])
})
test('refused by the other end: the same refusal, at once', async () => {
  const kept = inner(), failed = watchedConnector(kept.connector, 1000).connect(socket()); kept.waiting[0]!.fail(new Error('certificate')); await assert.rejects(failed, { message: 'certificate' })
})
test('every line to Firestore is made with it', () => {
  const source = readFileSync('src/main/network/firestore-rpc.ts', 'utf8')
  assert.match(source, /return new service\(channel\.address, closingSsl\(\), \{/); assert.doesNotMatch(source, /credentials\.createSsl\(\)[,)]/)
})
