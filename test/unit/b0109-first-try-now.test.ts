import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mock, test } from 'node:test'
import { connectivityState, status } from '@grpc/grpc-js'
import { FirestoreReader, type ReadCredentials } from '../../src/main/network/firestore-rpc'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'

// The user's own connection log, 12-25 (0.241.63): besides the hourly one, single listens ended some 35 times in 14 hours on a line that was well — the server
// broke the one stream (INTERNAL) or the line under it went — and each was listened to again only after a rest of 0.8–1.2 s, so the list said «연결 중…» (it
// waits 1 s). What has held 5 s is tried again at once, one time (contracts/458, 12-24 02:3x; tdesktop session_private.cpp:1079 _retryTimeout = 1, 1 ms).
const at = { seconds: '1790121600', nanos: 0 }, target = { query: { parent: documents, structuredQuery: { from: [{ collectionId: 'chats' }] } } }
const room = (id: string): FirestoreDocument => ({ name: `${documents}/chats/${id}`, updateTime: { seconds: '1', nanos: 0 }, fields: {} } as unknown as FirestoreDocument)
const flush = async (): Promise<void> => { for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve)) }
class FakeStream extends EventEmitter {
  written: { addTarget?: { targetId?: number; resumeToken?: unknown } }[] = []
  write(message: { addTarget?: { targetId?: number; resumeToken?: unknown } }): boolean { this.written.push(message); return true }
  cancel(): void {}
  get target() { return this.written.findLast(one => one.addTarget)!.addTarget! }
  say(token: string, ...docs: string[]): void {
    for (const id of docs) this.emit('data', { documentChange: { document: room(id), targetIds: [this.target.targetId ?? 1] } })
    this.emit('data', { targetChange: { targetChangeType: 'CURRENT', targetIds: [this.target.targetId ?? 1] } }); this.emit('data', { targetChange: { targetChangeType: 'NO_CHANGE', targetIds: [], readTime: at, resumeToken: token } })
  }
}
const broken = { code: status.INTERNAL, details: 'Received RST_STREAM with code 2 (Internal server error)' }, gone = { code: status.UNAVAILABLE, details: 'read ECONNRESET' }
type Way = 'a listen of its own' | 'the shared stream'
async function rig(way: Way) {
  const reader = new FirestoreReader({ signal: new AbortController().signal, authorize: async () => ({ idToken: 'id', appCheckToken: 'check', expiresAt: Date.now() + 3600000 }) } satisfies ReadCredentials), streams: FakeStream[] = [], stop = new AbortController()
  ;(reader as unknown as { client: { close(): void } }).client.close()
  ;(reader as unknown as { client: unknown }).client = { listen: () => { const stream = new FakeStream(); streams.push(stream); return stream }, close: () => {}, getChannel: () => ({ getConnectivityState: () => connectivityState.READY, watchConnectivityState: () => {} }) }
  const said: string[] = [], shown: string[] = [], events = { snapshot: (docs: ReadonlyMap<string, FirestoreDocument>) => { shown.push([...docs.keys()].map(name => name.split('/').at(-1)).join()) }, state: (state: string) => { said.push(state) }, reconnecting: () => { said.push('reconnecting') } }
  if (way === 'the shared stream') reader.listenTargets(stop.signal).add(target, events, 100); else reader.watch(target, stop.signal, events, 100)
  await flush(); streams[0]!.say('t1', 'a', 'b'); said.length = 0
  return { streams, said, shown, end: () => { stop.abort(); reader.close() } }
}
for (const way of ['a listen of its own', 'the shared stream'] as const) {
  test(`${way} that held 5 s and broke is tried again at once, from where it was; that failing, after a rest`, { timeout: 20000 }, async () => {
    mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() })
    try {
      for (const error of [broken, gone]) {
        const r = await rig(way); mock.timers.tick(6000); r.streams[0]!.emit('error', error); mock.timers.tick(1); await flush()
        assert.equal(r.streams.length, 2, error.details); assert.equal(r.streams[1]!.target.resumeToken, 't1'); r.streams[1]!.say('t2', 'c'); assert.equal(r.shown.at(-1), 'a,b,c'); assert.deepEqual(r.said, ['reconnecting', 'reconnecting', 'ready'])
        // Broken again within 5 s: it rests.
        mock.timers.tick(2000); r.streams[1]!.emit('error', error); mock.timers.tick(700); await flush(); assert.equal(r.streams.length, 2); mock.timers.tick(600); await flush(); assert.equal(r.streams.length, 3)
        // And so does a try that did not come to be current.
        r.streams[2]!.emit('error', error); mock.timers.tick(700); await flush(); assert.equal(r.streams.length, 3); r.end()
      }
    } finally { mock.timers.reset() }
  })
  test(`${way} the server turned away rests as before`, { timeout: 20000 }, async () => {
    mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() })
    try {
      const r = await rig(way); mock.timers.tick(6000); r.streams[0]!.emit('error', { code: status.RESOURCE_EXHAUSTED, details: 'Quota exceeded.' }); mock.timers.tick(700); await flush(); assert.equal(r.streams.length, 1); mock.timers.tick(600); await flush(); assert.equal(r.streams.length, 2); r.end()
    } finally { mock.timers.reset() }
  })
}
test('a listen the server broke before it was current does not go on from the same place a second time', { timeout: 20000 }, async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() })
  try {
    const r = await rig('a listen of its own'); mock.timers.tick(6000); r.streams[0]!.emit('error', broken); mock.timers.tick(1); await flush(); r.streams[1]!.emit('error', broken); mock.timers.tick(1300); await flush()
    assert.equal(r.streams.length, 3); assert.equal(r.streams[2]!.target.resumeToken, undefined); r.streams[2]!.say('t3', 'a'); assert.equal(r.shown.at(-1), 'a'); r.end()
  } finally { mock.timers.reset() }
})
