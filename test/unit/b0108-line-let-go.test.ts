import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { createServer, type ServerHttp2Session, type ServerHttp2Stream } from 'node:http2'
import type { AddressInfo } from 'node:net'
import { mock, test } from 'node:test'
import { Client, connectivityState, credentials as grpc, status } from '@grpc/grpc-js'
import { FirestoreReader, type ReadCredentials } from '../../src/main/network/firestore-rpc'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'
import { reachability } from '../../src/main/network/reachability'

// The user's own connection log, 12-24 · 12-25 (0.241.61 · 0.241.63): 45 times in 35 hours every list of an account said «연결 중…» at once, each time at the first
// listen opened on a line more than an hour old. The server lets such a line go as that listen comes (GOAWAY): what is on it goes on, but the channel is not READY
// any more, and 8 s later the listen was taken for one that had never connected (#458) — and the library drops what is left with its next keepalive anyway.
type Said = { targetChange: Record<string, unknown> } | { documentChange: Record<string, unknown> }
const at = { seconds: '1790121600', nanos: 0 }, target = { query: { parent: documents, structuredQuery: { from: [{ collectionId: 'chats' }] } } }
const room = (id: string): FirestoreDocument => ({ name: `${documents}/chats/${id}`, updateTime: { seconds: '1', nanos: 0 }, fields: {} } as unknown as FirestoreDocument)
const current = (token: string, id = 1): Said[] => [{ targetChange: { targetChangeType: 'CURRENT', targetIds: [id] } }, { targetChange: { targetChangeType: 'NO_CHANGE', targetIds: [], readTime: at, resumeToken: token } }]
const signedIn = (): ReadCredentials => ({ signal: new AbortController().signal, authorize: async () => ({ idToken: 'id', appCheckToken: 'check', expiresAt: Date.now() + 3600000 }) })
const pause = (ms: number): Promise<void> => new Promise(resolve => { setTimeout(resolve, ms) })
const flush = async (): Promise<void> => { for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve)) }

test('a line the server lets go at the next listen: the lists move to a new one, and nothing says the connection went', { timeout: 30000 }, async () => {
  const lines: ServerHttp2Session[] = [], open: { stream: ServerHttp2Stream; line: number; id: number }[] = []
  const frame = (value: Said): Buffer => { const body = Buffer.from(JSON.stringify(value)), head = Buffer.alloc(5); head.writeUInt32BE(body.length, 1); return Buffer.concat([head, body]) }
  const server = createServer(); server.on('session', line => { lines.push(line); line.on('error', () => {}) })
  server.on('stream', stream => {
    const line = lines.indexOf(stream.session as ServerHttp2Session); stream.on('error', () => {}); stream.respond({ ':status': 200, 'content-type': 'application/grpc' })
    stream.on('data', (chunk: Buffer) => { const id = (JSON.parse(chunk.subarray(5).toString()) as { addTarget?: { targetId: number } }).addTarget?.targetId; if (!id) return
      open.push({ stream, line, id }); if (open.length > 2 && line === 0) lines[0]!.goaway(0)
      for (const said of current(`t${open.length}`, id)) stream.write(frame(said)) })
  })
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done))
  const reader = new FirestoreReader(signedIn()); (reader as unknown as { client: { close(): void } }).client.close()
  const client = new Client(`127.0.0.1:${(server.address() as AddressInfo).port}`, grpc.createInsecure(), { 'grpc.keepalive_time_ms': 1500, 'grpc.keepalive_timeout_ms': 500, 'grpc.keepalive_permit_without_calls': 1 })
  ;(reader as unknown as { client: unknown }).client = { getChannel: () => client.getChannel(), close: () => client.close(),
    listen: () => client.makeBidiStreamRequest('/x/Listen', (value: object) => Buffer.from(JSON.stringify(value)), (value: Buffer) => JSON.parse(value.toString()) as object) }
  const stop = new AbortController(), said: string[] = [], seen: string[][] = []
  const listen = () => ({ snapshot: (docs: ReadonlyMap<string, FirestoreDocument>) => { seen.push([...docs.keys()].map(name => name.split('/').at(-1)!)) }, state: (state: string) => { if (state !== 'ready') said.push(state) }, reconnecting: () => { said.push('reconnecting') } })
  try {
    reader.watch(target, stop.signal, listen(), 100); const shared = reader.listenTargets(stop.signal); shared.add(target, listen(), 100)
    await pause(600); assert.deepEqual([lines.length, open.length], [1, 2]); said.length = 0
    // The next listen on it.
    reader.watch(target, stop.signal, { snapshot: () => {}, state: () => {} }, 100); await pause(3000)
    assert.equal(lines.length, 2); assert.deepEqual(said, []); assert.equal(open.filter(one => one.line === 1 && !one.stream.destroyed).length, 3, 'every listen is on the new line')
    seen.length = 0; for (const one of open.filter(one => one.line === 1)) for (const change of [{ documentChange: { document: room('new'), targetIds: [one.id] } }, ...current('later', one.id).slice(1)]) one.stream.write(frame(change))
    await pause(200); assert.deepEqual(seen, [['new'], ['new']]); assert.deepEqual(said, [])
  } finally { stop.abort(); reader.close(); client.close(); for (const line of lines) line.destroy(); server.close() }
})

class FakeStream extends EventEmitter {
  written: { addTarget?: { targetId?: number; resumeToken?: unknown } }[] = []; cancelled = false
  write(message: { addTarget?: { resumeToken?: unknown } }): boolean { this.written.push(message); return true }
  cancel(): void { this.cancelled = true }
  say(token: string): void { for (const said of current(token, this.written.findLast(one => one.addTarget)!.addTarget!.targetId ?? 1)) this.emit('data', said) }
}
function rig() {
  const reader = new FirestoreReader(signedIn()), streams: FakeStream[] = [], lines = { made: 0, state: connectivityState.READY, watchers: [] as (() => void)[] }
  ;(reader as unknown as { client: { close(): void } }).client.close()
  const fake = () => ({ listen: () => { const stream = new FakeStream(); streams.push(stream); return stream }, close: () => {},
    getChannel: () => ({ getConnectivityState: () => lines.state, watchConnectivityState: (_from: number, _until: unknown, done: () => void) => { lines.watchers.push(done) } }) })
  let now = fake(); Object.defineProperty(reader, 'client', { get: () => now, set: () => { lines.made++; now = fake() } })
  const said: string[] = [], events = { snapshot: () => {}, state: (state: string) => { if (state !== 'ready') said.push(state) }, reconnecting: () => { said.push('reconnecting') } }
  return { reader, streams, lines, said, events, moved: (state: number) => { lines.state = state; for (const done of lines.watchers.splice(0)) done() } }
}
async function clocked(run: () => Promise<void>): Promise<void> { mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() }); try { await run() } finally { mock.timers.reset() } }

test('a listen that has been answered is not taken for one that never connected; one that has not been still is', { timeout: 20000 }, () => clocked(async () => {
  for (const answered of [true, false]) {
    const r = rig(), stop = new AbortController(); r.reader.watch(target, stop.signal, r.events, 100); await flush(); if (answered) r.streams[0]!.say('t1')
    r.said.length = 0; r.lines.state = connectivityState.IDLE; mock.timers.tick(8100); await flush()
    assert.deepEqual([r.said, r.lines.made], answered ? [[], 0] : [['loading'], 1]); stop.abort(); r.reader.close()
  }
}))

test('let go in the middle, each listen moves once from where it was; one that broke goes the usual way, and none moves twice in a minute', { timeout: 20000 }, () => clocked(async () => {
  const r = rig(), stop = new AbortController(); r.reader.watch(target, stop.signal, r.events, 100); await flush(); r.streams[0]!.say('t1'); r.said.length = 0
  r.moved(connectivityState.IDLE); mock.timers.tick(300); await flush()
  assert.equal(r.streams.length, 2); assert.equal(String(r.streams[1]!.written[0]!.addTarget!.resumeToken), 't1'); assert.equal(r.streams[0]!.cancelled, false); r.lines.state = connectivityState.READY; r.streams[1]!.say('t2')
  assert.equal(r.streams[0]!.cancelled, true); assert.deepEqual([r.said, r.lines.made], [[], 0])
  r.moved(connectivityState.IDLE); mock.timers.tick(300); await flush(); assert.equal(r.streams.length, 2, 'a server that lets every line go is not run after')
  stop.abort(); r.reader.close()
  const b = rig(), over = new AbortController(); b.reader.watch(target, over.signal, b.events, 100); await flush(); b.streams[0]!.say('t1'); b.said.length = 0
  b.moved(connectivityState.IDLE); b.streams[0]!.emit('error', { code: status.UNAVAILABLE, details: 'read ECONNRESET' }); assert.deepEqual(b.said, ['reconnecting']); mock.timers.tick(300); await flush(); assert.equal(b.streams.length, 1, 'it waits its rest')
  over.abort(); b.reader.close()
}))

test('a line that broke whose listen has begun again within the moment is not left a second time', { timeout: 20000 }, () => clocked(async () => {
  for (const shared of [false, true]) {
    const r = rig(), stop = new AbortController(); if (shared) r.reader.listenTargets(stop.signal).add(target, r.events, 100); else r.reader.watch(target, stop.signal, r.events, 100)
    await flush(); r.streams[0]!.say('t1'); r.moved(connectivityState.IDLE); r.streams[0]!.emit('error', { code: status.UNAVAILABLE, details: 'read ECONNRESET' })
    r.reader.reconnectNow('socket'); await flush(); assert.equal(r.streams.length, 2); mock.timers.tick(300); await flush(); assert.equal(r.streams.length, 2); stop.abort(); r.reader.close()
  }
}))

test('a listen not current yet when its line is let go moves as soon as it is', { timeout: 20000 }, () => clocked(async () => {
  const r = rig(), stop = new AbortController(); r.reader.watch(target, stop.signal, r.events, 100); await flush(); r.streams[0]!.emit('data', { documentChange: { document: room('a'), targetIds: [1] } }); r.said.length = 0
  r.moved(connectivityState.IDLE); mock.timers.tick(300); await flush(); assert.equal(r.streams.length, 1); r.streams[0]!.say('t1'); await flush(); assert.equal(r.streams.length, 2); assert.deepEqual(r.said, [])
  stop.abort(); r.reader.close()
}))

test('the shared stream renews before its sign-in runs out without a word, as a list does', { timeout: 20000 }, () => clocked(async () => {
  const r = rig(), stop = new AbortController(), shared = r.reader.listenTargets(stop.signal); shared.add(target, r.events, 100); await flush(); r.streams[0]!.say('t1'); r.said.length = 0
  mock.timers.tick(45 * 60000 + 100); await flush(); assert.equal(r.streams.length, 2); assert.equal(String(r.streams[1]!.written[0]!.addTarget!.resumeToken), 't1'); assert.deepEqual(r.said, [])
  r.streams[1]!.emit('error', { code: status.UNAVAILABLE, details: 'read ECONNRESET' }); assert.deepEqual(r.said, ['reconnecting']); stop.abort(); r.reader.close()
}))

test('the system says the network is back: a line that looks alive is left too, and what listens on it goes on from where it was', { timeout: 20000 }, () => clocked(async () => {
  // tdesktop restarts every session on the system's word, whatever it looks like (mtp_instance.cpp:348-351 at be80088b6).
  const r = rig(), stop = new AbortController(); r.reader.watch(target, stop.signal, r.events, 100); r.reader.listenTargets(stop.signal).add(target, r.events, 100); await flush(); for (const stream of r.streams) stream.say('t1'); r.said.length = 0
  reachability.returned('socket'); await flush(); assert.deepEqual([r.lines.made, r.streams.length], [0, 2], 'another connection of this app says nothing of this one')
  reachability.returned('system'); await flush(); assert.deepEqual([r.lines.made, r.streams.length], [1, 4]); assert.deepEqual(r.streams.slice(2).map(stream => String(stream.written[0]!.addTarget!.resumeToken)), ['t1', 't1']); assert.deepEqual(r.said, [])
  // One still loading begins anew: its line may be dead.
  const first = rig(), over = new AbortController(); first.reader.watch(target, over.signal, first.events, 100); await flush(); reachability.returned('system'); await flush(); assert.equal(first.streams.length, 2); assert.equal(first.streams[0]!.cancelled, true)
  for (const each of [stop, over]) each.abort(); r.reader.close(); first.reader.close()
}))
