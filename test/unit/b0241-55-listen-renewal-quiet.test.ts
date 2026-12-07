import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mock, test } from 'node:test'
import { FirestoreReader, type ReadCredentials } from '../../src/main/network/firestore-rpc'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'

// Review 12-01 14:5x (user «데스크탑버전 연결중 칸이 중간중간 뜨는데 왜그래?»): the chat list's listen is renewed on purpose
// before its sign-in runs out (every min(lifetime, 45 min)), and the renewal said «reconnecting» first and read the whole
// list again from nothing — so the list said «연결 중…» whenever the new stream took more than a second, and sends, reads and
// notifications paused meanwhile. Telegram shows «Connecting» only while its main connection is really down (tdesktop
// window_connecting_widget.cpp:307-345). Now the planned renewal is make-before-break: a new stream resumes from the last
// consistent snapshot, nothing is told to the watcher, the old stream closes once the new one is current; a new stream that
// fails goes the usual way, and a real drop still says «reconnecting».
const room = (id: string, seconds: number): FirestoreDocument => ({
  name: `${documents}/chats/${id}`, updateTime: { seconds: String(seconds), nanos: 0 }, fields: { name: { stringValue: id } }
} as unknown as FirestoreDocument)
const at = { seconds: '1790121600', nanos: 0 }
class FakeStream extends EventEmitter {
  written: { addTarget?: { resumeToken?: unknown } }[] = []
  cancelled = false
  write(message: { addTarget?: { resumeToken?: unknown } }): boolean { this.written.push(message); return true }
  cancel(): void { this.cancelled = true }
}
// A sign-in that runs out 31.5 s from now: the reader renews its listen 1.5 s after it opens (lifetime − 30 s). The timers
// and the clock are mocked (review 15:5x: the first red, on the old code, never stopped its renewals and held a seat 41 min);
// every test stops its watch whatever happens, and has a time limit.
const credentials: ReadCredentials = { signal: new AbortController().signal, authorize: async () => ({ idToken: 'id', appCheckToken: 'check', expiresAt: Date.now() + 31500 }) }
function listenReader() {
  const reader = new FirestoreReader(credentials), streams: FakeStream[] = []
  ;(reader as unknown as { client: unknown }).client = { listen: () => { const stream = new FakeStream(); streams.push(stream); return stream }, close: () => {},
    getChannel: () => ({ getConnectivityState: () => 2 }) }
  return { reader, streams }
}
const target = { query: { parent: documents, structuredQuery: { from: [{ collectionId: 'chats' }] } } }
const flush = async (): Promise<void> => { for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve)) }
function current(stream: FakeStream, token: string, docs: FirestoreDocument[] = []): void {
  for (const doc of docs) stream.emit('data', { documentChange: { document: doc, targetIds: [1] } })
  stream.emit('data', { targetChange: { targetChangeType: 'CURRENT', targetIds: [1] } })
  stream.emit('data', { targetChange: { targetChangeType: 'NO_CHANGE', targetIds: [], readTime: at, resumeToken: Buffer.from(token) } })
}
async function within(run: (stops: (() => void)[]) => Promise<void>): Promise<void> {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() })
  const stops: (() => void)[] = []
  try { await run(stops) } finally { for (const stop of stops) stop(); mock.timers.reset() }
}

test('L-1 the planned renewal says nothing, resumes from the last snapshot and closes the old stream once the new one is current', { timeout: 20000 }, () => within(async stops => {
  const { reader, streams } = listenReader()
  const said: string[] = [], snapshots: string[][] = []
  stops.push(reader.watch(target, new AbortController().signal, {
    snapshot: docs => snapshots.push([...docs.keys()].map(name => name.split('/').at(-1)!).sort()),
    state: state => said.push(state), reconnecting: () => said.push('reconnecting') }, 100))
  await flush()
  current(streams[0]!, 't1', [room('a', 1), room('b', 2)])
  said.length = 0
  mock.timers.tick(1600); await flush()
  assert.equal(streams.length, 2, 'renewed')
  assert.equal(String(streams[1]!.written[0]!.addTarget!.resumeToken), 't1', 'from the last consistent snapshot')
  assert.deepEqual(said.filter(state => state !== 'ready'), [], 'nothing said while it renews')
  assert.equal(streams[0]!.cancelled, false, 'the old stream stays until the new one is current')
  current(streams[1]!, 't2', [room('c', 3)])
  assert.deepEqual(snapshots.at(-1), ['a', 'b', 'c'], 'the kept rooms and the one change')
  assert.equal(streams[0]!.cancelled, true, 'then the old one closes')
  assert.deepEqual(said.filter(state => state !== 'ready'), [])
}))

test('L-2 a new stream that fails goes the usual way; a real drop still says reconnecting', { timeout: 20000 }, () => within(async stops => {
  const { reader, streams } = listenReader()
  const said: string[] = []
  stops.push(reader.watch(target, new AbortController().signal, { snapshot: () => {}, state: state => said.push(state), reconnecting: () => said.push('reconnecting') }, 100))
  await flush()
  current(streams[0]!, 't1', [room('a', 1)])
  mock.timers.tick(1600); await flush()
  assert.equal(streams.length, 2, 'renewed')
  streams[1]!.emit('error', Object.assign(new Error('unavailable'), { code: 14 }))
  assert.ok(said.includes('reconnecting'), 'the failed renewal says it')
  assert.equal(streams[0]!.cancelled, true, 'and lets the old stream go')
  const plain = listenReader(), heard: string[] = []
  stops.push(plain.reader.watch(target, new AbortController().signal, { snapshot: () => {}, state: state => heard.push(state), reconnecting: () => heard.push('reconnecting') }, 100))
  await flush()
  current(plain.streams[0]!, 't1', [room('a', 1)])
  plain.streams[0]!.emit('end')
  assert.ok(heard.includes('reconnecting'), 'a real drop')
}))
