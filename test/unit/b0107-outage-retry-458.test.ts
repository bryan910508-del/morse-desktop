import assert from 'node:assert/strict'
import { EventEmitter, once } from 'node:events'
import { createServer, type AddressInfo } from 'node:http'
import { mock, test } from 'node:test'
import { connectivityState, status } from '@grpc/grpc-js'
import { io } from 'socket.io-client'
import { WebSocketServer } from 'ws'
import * as restore from '../../src/main/auth/restore-retry'
import { FirestoreReader, type ReadCredentials } from '../../src/main/network/firestore-rpc'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'
import { SocketMessageTransport } from '../../src/main/network/socket-transport'

// #458 (the user, 12-21: «텔레그램은 작동하는데 왜 내 앱은 계속 연결 중이니»): a network that opens for 5–20 s and closes again. Telegram Desktop tries
// again at most 4 s after a try that did not get out (mtproto/session_private.cpp:38 kOutageRetryInterval, :1214-1216) and gives one connection 1–8 s
// (:36-37); here a listen waited up to 30 s, its channel up to 120 s and the socket up to 30 s, so a short opening was missed.
const tick = async (): Promise<void> => { for (let i = 0; i < 20; i++) await Promise.resolve(); await new Promise(resolve => setImmediate(resolve)) }
const credentials: ReadCredentials = { signal: new AbortController().signal, authorize: async () => ({ idToken: 'id', appCheckToken: 'check', expiresAt: Date.now() + 3600000 }) }
class FakeStream extends EventEmitter {
  written: { addTarget?: { resumeToken?: unknown } }[] = []
  write(message: { addTarget?: { resumeToken?: unknown } }): boolean { this.written.push(message); return true }
  cancel(): void {}
}
const doc = (id: string): FirestoreDocument => ({ name: `${documents}/chats/${id}`, updateTime: { seconds: '1', nanos: 0 }, fields: {} } as unknown as FirestoreDocument)
const at = { seconds: '1790121600', nanos: 0 }, target = { query: { parent: documents, structuredQuery: { from: [{ collectionId: 'chats' }] } } }
const unsent = { code: status.UNAVAILABLE, details: 'No connection established. Last error: connect ECONNREFUSED 1.2.3.4:443. Resolution note: ' }
const dropped = { code: status.UNAVAILABLE, details: 'read ECONNRESET' }
const busy = { code: status.RESOURCE_EXHAUSTED, details: 'Quota exceeded.' }
function rig() {
  const reader = new FirestoreReader(credentials), streams: FakeStream[] = []
  const channel = { state: connectivityState.TRANSIENT_FAILURE, watchers: [] as ((error?: Error) => void)[], closed: 0 }
  const real = (reader as unknown as { client: { close(): void } }).client; real.close()
  const fake = () => ({ listen: () => { const stream = new FakeStream(); streams.push(stream); return stream }, close: () => { channel.closed++ },
    getChannel: () => ({ getConnectivityState: () => channel.state, watchConnectivityState: (_from: number, _until: unknown, done: (error?: Error) => void) => { channel.watchers.push(done) } }) })
  // A channel the reader makes anew is another stand-in with the same state; how many it made is counted.
  const made = { count: 0 }
  let now = fake()
  Object.defineProperty(reader, 'client', { get: () => now, set: (next: { close(): void }) => { made.count++; next.close(); now = fake() } })
  return { reader, streams, channel, made, moved: (state: number) => { channel.state = state; for (const done of channel.watchers.splice(0)) done() } }
}
const current = (stream: FakeStream, token: string): void => {
  stream.emit('data', { targetChange: { targetChangeType: 'CURRENT', targetIds: [1] } })
  stream.emit('data', { targetChange: { targetChangeType: 'NO_CHANGE', targetIds: [], readTime: at, resumeToken: Buffer.from(token) } })
}
// The waits between tries while every one ends with `error`, on a clock the test moves.
async function waits(error: object, tries: number, listen: (reader: FirestoreReader, signal: AbortSignal) => unknown): Promise<number[]> {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const r = rig(), stop = new AbortController(), found: number[] = []
  try {
    listen(r.reader, stop.signal); await tick()
    for (let i = 0; i < tries; i++) {
      const seen = r.streams.length; r.streams.at(-1)!.emit('error', error); await tick()
      let waited = 0
      while (r.streams.length === seen && waited < 130000) { mock.timers.tick(100); waited += 100; await tick() }
      found.push(waited)
    }
    return found
  } finally { stop.abort(); r.reader.close(); mock.timers.reset() }
}
// The waits when every listen becomes current and is dropped `stays` later.
async function waitsAfterCurrent(stays: number, tries: number, listen: (reader: FirestoreReader, signal: AbortSignal) => unknown): Promise<number[]> {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const r = rig(), stop = new AbortController(), found: number[] = []
  try {
    listen(r.reader, stop.signal); await tick()
    for (let i = 0; i < tries; i++) {
      const stream = r.streams.at(-1)!, id = (stream.written.at(-1) as { addTarget?: { targetId?: number } }).addTarget!.targetId!
      stream.emit('data', { targetChange: { targetChangeType: 'CURRENT', targetIds: [id] } })
      stream.emit('data', { targetChange: { targetChangeType: 'NO_CHANGE', targetIds: [], readTime: at, resumeToken: Buffer.from(`t${i}`) } })
      for (let gone = 0; gone < stays; gone += 100) { mock.timers.tick(100); await tick() }
      const seen = r.streams.length; assert.equal(r.streams.at(-1), stream, 'it stayed'); stream.emit('error', dropped); await tick()
      let waited = 0
      while (r.streams.length === seen && waited < 130000) { mock.timers.tick(100); waited += 100; await tick() }
      found.push(waited)
    }
    return found
  } finally { stop.abort(); r.reader.close(); mock.timers.reset() }
}
const one = (reader: FirestoreReader, signal: AbortSignal) => reader.watch(target, signal, { snapshot: () => {}, state: () => {} }, 81)
const many = (reader: FirestoreReader, signal: AbortSignal) => reader.listenTargets(signal).add(target, { snapshot: () => {}, state: () => {} }, 81)

for (const [name, listen] of [['a watch', one], ['a shared listen', many]] as const) {
  test(`${name} that could not get out tries again within 4 s, however long the outage`, { timeout: 60000 }, async () => {
    for (const error of [unsent, dropped]) { const all = await waits(error, 9, listen); assert.ok(all.every(ms => ms <= 4100), all.join(' ')); assert.ok(all[0]! <= 1300) }
  })
  test(`${name} the server itself pushed back waits longer each time, as before`, { timeout: 60000 }, async () => {
    const all = await waits(busy, 7, listen); assert.ok(all.at(-1)! >= 20000, all.join(' '))
  })
  test(`${name} dropped 2 s after it was current, five times, waits longer each time; one that held 5 s begins again at 1 s (rule 3, 12-23)`, { timeout: 60000 }, async () => {
    const short = await waitsAfterCurrent(2000, 5, listen)
    assert.ok(short[0]! <= 1100 && short[1]! > 1500 && short[1]! <= 2100 && short.slice(2).every(ms => ms > 3100 && ms <= 4100), short.join(' '))
    const long = await waitsAfterCurrent(6000, 4, listen); assert.ok(long.every(ms => ms <= 1100), long.join(' '))
  })
  test(`${name} waiting goes at once when its channel connects`, async () => {
    const r = rig(), stop = new AbortController()
    try {
      listen(r.reader, stop.signal); await tick()
      for (let i = 0; i < 1; i++) { r.streams.at(-1)!.emit('error', unsent); await tick() }
      const seen = r.streams.length; r.moved(connectivityState.READY); await tick()
      assert.equal(r.streams.length, seen + 1)
    } finally { stop.abort(); r.reader.close() }
  })
}

test('a channel rests 4 s at most between its own tries, its name\'s lookup too', () => {
  const reader = new FirestoreReader(credentials)
  try {
    const options = (reader as unknown as { client: { getChannel(): { internalChannel: { options: Record<string, number> } } } }).client.getChannel().internalChannel.options
    assert.ok(options['grpc.max_reconnect_backoff_ms']! * 1.2 <= 4000, String(options['grpc.max_reconnect_backoff_ms']))
  } finally { reader.close() }
})

test('a connection not made in 8 s is given up and made anew, and one just begun is let finish', { timeout: 60000 }, async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const r = rig(), stop = new AbortController()
  try {
    r.channel.state = connectivityState.CONNECTING
    one(r.reader, stop.signal); await tick()
    mock.timers.tick(5000); await tick(); assert.equal(r.made.count, 0, 'five seconds in, the same one'); assert.equal(r.streams.length, 1)
    for (let i = 0; i < 80 && !r.made.count; i++) { mock.timers.tick(100); await tick() }
    assert.equal(r.made.count, 1, 'made anew')
    for (let i = 0; i < 11; i++) { mock.timers.tick(100); await tick() }
    assert.equal(r.streams.length, 2)
    mock.timers.tick(5000); await tick(); assert.equal(r.made.count, 1, 'and that one let finish')
  } finally { stop.abort(); r.reader.close(); mock.timers.reset() }
})

test('an hour-old channel that has just begun to connect again is let finish, however many listens join it; all of them leave it when it hangs', { timeout: 60000 }, async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const r = rig(), stop = new AbortController()
  try {
    mock.timers.tick(3600000); r.channel.state = connectivityState.CONNECTING
    one(r.reader, stop.signal); await tick(); mock.timers.tick(50); one(r.reader, stop.signal); many(r.reader, stop.signal); await tick()
    assert.equal(r.made.count, 0); assert.equal(r.streams.length, 3)
    for (let i = 0; i < 95; i++) { mock.timers.tick(100); await tick() }
    assert.equal(r.made.count, 1, 'made anew once'); assert.equal(r.streams.length, 6, 'and all three listen on it')
  } finally { stop.abort(); r.reader.close(); mock.timers.reset() }
})

test('a watch that lost its line goes on from its last snapshot — only what changed is read — and one whose count disagrees from nothing', { timeout: 20000 }, async () => {
  const r = rig(), stop = new AbortController(), rows: string[][] = []
  const next = async (seen: number) => { for (let i = 0; i < 300 && r.streams.length === seen; i++) await new Promise(resolve => setTimeout(resolve, 10)); await tick() }
  try {
    r.reader.watch(target, stop.signal, { snapshot: docs => rows.push([...docs.keys()].map(name => name.split('/').at(-1)!).sort()), state: () => {}, reconnecting: () => {} }, 81); await tick()
    r.streams[0]!.emit('data', { documentChange: { document: doc('a'), targetIds: [1] } }); current(r.streams[0]!, 't1')
    r.streams[0]!.emit('error', dropped); await next(1)
    assert.equal(String(r.streams[1]!.written[0]!.addTarget!.resumeToken), 't1')
    r.streams[1]!.emit('error', unsent); await next(2)
    assert.equal(String(r.streams[2]!.written[0]!.addTarget!.resumeToken), 't1', 'a try that did not get out keeps it')
    r.streams[2]!.emit('data', { documentChange: { document: doc('b'), targetIds: [1] } }); current(r.streams[2]!, 't2')
    assert.deepEqual(rows.at(-1), ['a', 'b'])
    r.streams[2]!.emit('data', { filter: { targetId: 1, count: 9 } }); await next(3)
    assert.equal(r.streams[3]!.written[0]!.addTarget!.resumeToken, undefined)
  } finally { stop.abort(); r.reader.close() }
})

// The most the socket rests after one connect error, as Socket.IO holds it.
async function socketRest(url: string): Promise<number[]> {
  const rests: number[] = []
  let manager: { reconnectionDelayMax(): number } | undefined
  const open = ((_url: string, options: object) => { const socket = io(url, { ...options, reconnectionDelay: 10, randomizationFactor: 0, forceNew: true }); manager = socket.io; return socket }) as unknown as ConstructorParameters<typeof SocketMessageTransport>[2]
  const transport = new SocketMessageTransport('test', { state: () => {}, message: () => {}, needsReconciliation: () => {}, step: step => { if (step === 'connect-error') rests.push(manager!.reconnectionDelayMax()) } }, open)
  transport.connect({ uid: 'u1', sessionId: 's1', idToken: async () => 'a.b.c' })
  try { for (let i = 0; i < 300 && rests.length < 3; i++) await new Promise(resolve => setTimeout(resolve, 10)) } finally { transport.stop() }
  return rests
}
test('the socket: a try that did not get out rests 4 s at most; one the server turned away rests up to 30 s, as before', { timeout: 20000 }, async () => {
  const server = createServer((_request, response) => { response.statusCode = 502; response.end() }); server.on('upgrade', (_request, socket) => { socket.end('HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\n\r\n') })
  server.listen(0, '127.0.0.1'); await once(server, 'listening')
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const refused = await socketRest(url); assert.ok(refused.length >= 3 && refused.every(ms => ms === 30000), refused.join(' '))
  server.close(); await once(server, 'close')
  const gone = await socketRest(url); assert.ok(gone.length >= 3 && gone.every(ms => ms <= 4000 && ms >= 2500), gone.join(' '))
})

test('a saved account that could not get out is restored again within 4 s; one the server failed waits as before', () => {
  const delay = (restore as { restoreDelay?: (attempt: number, unreached: boolean) => number }).restoreDelay ?? restore.restoreRetryDelay
  for (const attempt of [0, 1, 2, 3, 9]) assert.ok(delay(attempt, true) <= 4000, String(delay(attempt, true)))
  assert.deepEqual([0, 1, 2, 3, 9].map(attempt => delay(attempt, false)), [5000, 15000, 45000, 120000, 120000])
})

// A server of Socket.IO's own words, that takes the registration and closes the line `stays` later; `gap`: from each close to the next connection.
async function gapsAfterRegistering(stays: number, tries: number): Promise<number[]> {
  const server = new WebSocketServer({ port: 0, host: '127.0.0.1' }), gaps: number[] = []
  await once(server, 'listening')
  let closed = 0
  server.on('connection', line => {
    if (closed) gaps.push(Date.now() - closed)
    line.send('0{"sid":"s","upgrades":[],"pingInterval":25000,"pingTimeout":20000,"maxPayload":1000000}')
    line.on('message', data => {
      const said = String(data)
      if (said.startsWith('40')) line.send('40{"sid":"n"}')
      else if (said.startsWith('42["register"')) {
        line.send('42["registered",{"ok":true,"uid":"u1","clientProtocolVersion":2,"capabilities":["durable-message-ack","session-bound-registration"]}]')
        setTimeout(() => { closed = Date.now(); line.terminate() }, stays)
      }
    })
  })
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const open = ((_url: string, options: object) => io(url, { ...options, randomizationFactor: 0, forceNew: true })) as unknown as ConstructorParameters<typeof SocketMessageTransport>[2]
  const transport = new SocketMessageTransport('test', { state: () => {}, message: () => {}, needsReconciliation: () => {} }, open)
  transport.connect({ uid: 'u1', sessionId: 's1', idToken: async () => 'a.b.c' })
  try { for (let i = 0; i < 2500 && gaps.length < tries; i++) await new Promise(resolve => setTimeout(resolve, 10)) }
  finally { transport.stop(); for (const line of server.clients) line.terminate(); server.close() }
  return gaps
}
test('the socket dropped soon after it registered rests longer each time; one that held 5 s begins again at 1 s (rule 3, 12-23)', { timeout: 40000 }, async () => {
  // One after the other: a socket that registers sends every other one that waits at once (reachability.returned).
  const short = await gapsAfterRegistering(200, 3), long = await gapsAfterRegistering(5200, 2)
  assert.ok(short.length === 3 && short[0]! < 1500 && short[1]! >= 1900 && short[1]! < 2600 && short[2]! >= 3100 && short[2]! < 4600, short.join(' '))
  assert.ok(long.length === 2 && long.every(ms => ms < 1500), long.join(' '))
})
