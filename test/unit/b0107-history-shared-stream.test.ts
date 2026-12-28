import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { FirestoreReader, type ReadCredentials, type WatchEvents } from '../../src/main/network/firestore-rpc'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'

// #294 first open (review 18:3x, reports/desktop/2026-12-14-first-open-ms): a room's history listened on a new Listen stream
// waited ≈1.3 s for the server to start it; added to a stream already open its first documents came in 0.35 s. tdesktop asks
// for a room's history over its one connection (history_widget.cpp:4988- getHistory), never a new one per room.
const message = (chat: string, id: string): FirestoreDocument => ({
  name: `${documents}/chats/${chat}/messages/${id}`, updateTime: { seconds: '1790121600', nanos: 0 },
  fields: { text: { stringValue: 'x' } }
} as unknown as FirestoreDocument)
const tick = () => new Promise(resolve => setImmediate(resolve))
type Written = { addTarget?: { targetId: number; resumeToken?: unknown; query?: { parent: string } }; removeTarget?: number }
class FakeStream extends EventEmitter {
  written: Written[] = []
  cancelled = false
  write(item: Written): boolean { this.written.push(item); return true }
  cancel(): void { this.cancelled = true }
  added(chat: string): Written['addTarget'] { return this.written.filter(item => item.addTarget?.query?.parent.endsWith(`/chats/${chat}`)).at(-1)?.addTarget }
}
const credentials: ReadCredentials = { signal: new AbortController().signal, authorize: async () => ({ idToken: 'id', appCheckToken: 'check', expiresAt: Date.now() + 3600000 }) }
const at = { seconds: '1790121600', nanos: 0 }
function listenReader() {
  const reader = new FirestoreReader(credentials), streams: FakeStream[] = []
  ;(reader as unknown as { client: unknown }).client = { listen: () => { const stream = new FakeStream(); streams.push(stream); return stream }, close: () => {}, getChannel: () => ({ getConnectivityState: () => 2 }) }
  return { reader, streams }
}
const room = (chat: string) => ({ query: { parent: `${documents}/chats/${chat}`, structuredQuery: { from: [{ collectionId: 'messages' }] } } })
function recorder() {
  const seen = { snapshots: [] as string[][], readTimes: [] as unknown[], states: [] as string[], tokens: [] as string[] }
  const events: WatchEvents = {
    snapshot: (docs, readTime) => { seen.snapshots.push([...docs.keys()].map(name => name.split('/').at(-1)!).sort()); seen.readTimes.push(readTime) },
    state: (state, error) => seen.states.push(error ? `${state}:${error.code}` : state),
    reconnecting: () => seen.states.push('reconnecting'),
    resumeToken: token => seen.tokens.push(String(token))
  }
  return { seen, events }
}
const consistent = (stream: FakeStream, ids: number[], token?: string) => stream.emit('data', { targetChange: { targetChangeType: 'NO_CHANGE', targetIds: ids, readTime: at, ...(token ? { resumeToken: Buffer.from(token) } : {}) } })

test('the reader opens its history stream before any room (warmHistory), and a room opened then rides it — no new stream', async () => {
  const { reader, streams } = listenReader()
  reader.warmHistory()
  await tick()
  assert.equal(streams.length, 1, 'open with no target')
  assert.equal(streams[0]!.written.length, 0, 'nothing asked of it yet — no reads')
  const a = recorder()
  reader.historyTargets().add(room('a'), a.events, 81)
  await tick()
  assert.equal(streams.length, 1, 'the room is added to the open stream')
  assert.ok(streams[0]!.added('a'), 'addTarget on it')
  reader.close()
})

test('leaving a room removes its target; the stream stays open for the next room', async () => {
  const { reader, streams } = listenReader()
  const a = recorder(), b = recorder()
  const leave = reader.historyTargets().add(room('a'), a.events, 81)
  await tick()
  const ida = streams[0]!.added('a')!.targetId
  leave()
  assert.equal(streams[0]!.written.at(-1)!.removeTarget, ida, 'removeTarget for the room left')
  assert.equal(streams[0]!.cancelled, false, 'not closed with its last target')
  reader.historyTargets().add(room('b'), b.events, 81)
  await tick()
  assert.equal(streams.length, 1, 'the next room rides the same stream')
  assert.ok(streams[0]!.added('b'))
  reader.close()
})

test('a kept page starts its room from its token and documents: shown as reconnecting, snapshots carry the read time', async () => {
  const { reader, streams } = listenReader()
  const a = recorder()
  reader.historyTargets().add(room('a'), a.events, 81, undefined, { token: Buffer.from('kept'), documents: new Map([[message('a', 'm1').name, message('a', 'm1')]]) })
  await tick()
  const added = streams[0]!.added('a')!
  assert.equal(String(added.resumeToken), 'kept', 'only what changed since is asked for')
  assert.ok(!a.seen.states.includes('loading'), 'the kept page stays on screen')
  streams[0]!.emit('data', { documentChange: { document: message('a', 'm2'), targetIds: [added.targetId] } })
  streams[0]!.emit('data', { targetChange: { targetChangeType: 'CURRENT', targetIds: [added.targetId] } })
  consistent(streams[0]!, [added.targetId], 't1')
  assert.deepEqual(a.seen.snapshots.at(-1), ['m1', 'm2'], 'the kept document and the change')
  assert.deepEqual(a.seen.readTimes.at(-1), at, 'the read time the rows are stamped with (history-reader stamp)')
  reader.close()
})

test('the stream ending listens every room again from its own token — no document lost; an empty stream waits for a room', async () => {
  const { reader, streams } = listenReader()
  const a = recorder(), b = recorder()
  const targets = reader.historyTargets()
  targets.add(room('a'), a.events, 81)
  const leaveB = targets.add(room('b'), b.events, 81)
  await tick()
  const ida = streams[0]!.added('a')!.targetId, idb = streams[0]!.added('b')!.targetId
  streams[0]!.emit('data', { documentChange: { document: message('a', 'm1'), targetIds: [ida] } })
  streams[0]!.emit('data', { documentChange: { document: message('b', 'n1'), targetIds: [idb] } })
  streams[0]!.emit('data', { targetChange: { targetChangeType: 'CURRENT', targetIds: [ida, idb] } })
  consistent(streams[0]!, [ida, idb], 'ta')
  streams[0]!.emit('end')
  reader.reconnectNow()
  await tick()
  assert.equal(streams.length, 2)
  assert.equal(String(streams[1]!.added('a')!.resumeToken), 'ta')
  assert.equal(String(streams[1]!.added('b')!.resumeToken), 'ta')
  const next = streams[1]!.added('a')!.targetId
  streams[1]!.emit('data', { documentChange: { document: message('a', 'm2'), targetIds: [next] } })
  streams[1]!.emit('data', { targetChange: { targetChangeType: 'CURRENT', targetIds: [next] } })
  consistent(streams[1]!, [next])
  assert.deepEqual(a.seen.snapshots.at(-1), ['m1', 'm2'], 'kept across the drop')
  assert.deepEqual(b.seen.snapshots.at(-1), ['n1'], 'the other room keeps its documents too')
  leaveB()
  reader.close()
})

test('an empty history stream that ends is not retried; the next room opens it again', async () => {
  const { reader, streams } = listenReader()
  reader.warmHistory()
  await tick()
  streams[0]!.emit('end')
  reader.reconnectNow()
  await tick()
  assert.equal(streams.length, 1, 'nothing to listen to — no new stream')
  reader.historyTargets().add(room('a'), recorder().events, 81)
  await tick()
  assert.equal(streams.length, 2)
  assert.ok(streams[1]!.added('a'))
  reader.close()
})

test('a shared watch rides the history stream and stops with its signal; a read-time resume keeps a stream of its own', async () => {
  const { reader, streams } = listenReader()
  reader.warmHistory()
  await tick()
  const abort = new AbortController()
  reader.watch(room('a'), abort.signal, recorder().events, 81, undefined, { token: Buffer.from('k'), documents: new Map() }, { shared: true })
  await tick()
  assert.equal(streams.length, 1)
  const id = streams[0]!.added('a')!.targetId
  assert.equal(String(streams[0]!.added('a')!.resumeToken), 'k')
  abort.abort()
  assert.equal(streams[0]!.written.at(-1)!.removeTarget, id, 'stopped with its signal')
  reader.watch(room('b'), new AbortController().signal, recorder().events, 81, undefined, { readTime: at, documents: new Map() }, { shared: true })
  await tick()
  assert.equal(streams.length, 2, 'a read-time resume is a stream of its own')
  reader.close()
})

test('the wiring: the room history rides the reader\'s history stream, warmed when the session is ready', () => {
  const history = readFileSync('src/main/accounts/history-reader.ts', 'utf8')
  assert.match(history, /this\.stopTail = this\.reader\.watch\(\{ query: \{ parent: `\$\{documents\}\/chats\/\$\{this\.dialog\.summary\.id\}`, structuredQuery \} \}/)
  assert.match(history, /kept \? \{ token: kept\.token, documents: new Map\(kept\.documents\.map\(doc => \[doc\.name, doc\]\)\) \} : undefined, \{ shared: true \}\)/, 'the room tail rides the shared stream')
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /reader\.warmHistory\(\)/)
})

// Names, pins, notes and rooms share the stream (2026-12-25): what one of them cannot take ends that one, as its own stream's end did, and not the room open beside it.
test('a watcher that cannot take its rows, or a row that is no document, ends that target alone', async end => {
  const { reader, streams } = listenReader(), a = recorder(), b = recorder(), c = recorder(); end.after(() => reader.close())
  const targets = reader.historyTargets(); targets.add(room('a'), { ...a.events, snapshot: () => { throw new Error('not one of mine') } }, 81); targets.add(room('b'), b.events, 81); targets.add(room('c'), c.events, 81); await tick()
  const stream = streams[0]!, id = (chat: string): number => stream.added(chat)!.targetId, change = (chat: string, document: unknown) => stream.emit('data', { documentChange: { document, targetIds: [id(chat)] } })
  for (const chat of ['a', 'b', 'c']) { change(chat, message(chat, 'm1')); stream.emit('data', { targetChange: { targetChangeType: 'CURRENT', targetIds: [id(chat)] } }) }
  consistent(stream, [], 't')
  const said = (one: typeof a): string[] => one.seen.states.filter((state, index, all) => state !== all[index - 1])
  assert.deepEqual([said(a), said(b), said(c), b.seen.snapshots], [['loading', 'error:data'], ['loading', 'ready'], ['loading', 'ready'], [['m1']]])
  change('c', { name: 'elsewhere' })
  assert.deepEqual([said(b), said(c), stream.cancelled, stream.written.filter(item => item.removeTarget).map(item => item.removeTarget)], [['loading', 'ready'], ['loading', 'ready', 'error:data'], false, [id('a'), id('c')]])
  change('b', message('b', 'm2')); consistent(stream, [], 'u'); assert.deepEqual(b.seen.snapshots.at(-1), ['m1', 'm2'])
})
