import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mock, test } from 'node:test'
import { connectivityState, status } from '@grpc/grpc-js'
import { linkState } from '../../src/main/accounts/link-state'
import { FirestoreReader, type ReadCredentials } from '../../src/main/network/firestore-rpc'
import { documents } from '../../src/main/network/firestore-values'
import { reachability } from '../../src/main/network/reachability'
import { shownLink } from '../../src/shared/link-shown'

// Review 12-25 14:02: with a line let go and a break of a moment no longer said (b0108, b0109-first-try-now), a network that is really gone still says
// «연결 중…» — a second after the lists lost it, as before —, for as long as it is gone, and it goes when the server answers.
const at = { seconds: '1790121600', nanos: 0 }, target = { query: { parent: documents, structuredQuery: { from: [{ collectionId: 'chats' }] } } }
const flush = async (): Promise<void> => { for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve)) }
type Line = 'up' | 'refused' | 'silent'
class FakeStream extends EventEmitter {
  gone = false; id = 1; asked = false
  constructor(private readonly line: () => Line) { super() }
  write(message: { addTarget?: { targetId?: number } }): boolean {
    if (message.addTarget) this.id = message.addTarget.targetId ?? 1
    this.asked = true; setImmediate(() => this.answer()); return true
  }
  // One asked on a line still being made is answered when that line is up.
  answer(): void {
    if (this.gone || !this.asked) return
    if (this.line() === 'up') { this.asked = false; this.emit('data', { targetChange: { targetChangeType: 'CURRENT', targetIds: [this.id] } }); this.emit('data', { targetChange: { targetChangeType: 'NO_CHANGE', targetIds: [], readTime: at, resumeToken: 't' } }) }
    else if (this.line() === 'refused') this.emit('error', { code: status.UNAVAILABLE, details: 'No connection established. Last error: connect ENETUNREACH' })
  }
  cancel(): void { this.gone = true }
}
for (const way of ['a listen of its own', 'the shared stream'] as const) for (const [name, cut, line] of [
  ['the line breaks and none can be made', 'broken', 'refused'], ['the line breaks and a new one hangs', 'broken', 'silent'],
  ['the server lets the line go and a new one hangs', 'let go', 'silent'], ['the server lets the line go and none can be made', 'let go', 'refused']] as const)
  test(`${way}: ${name} — it says so until the server answers`, { timeout: 20000 }, async () => {
    mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() })
    let now: Line = 'up', state = connectivityState.READY, watchers: (() => void)[] = []
    const reader = new FirestoreReader({ signal: new AbortController().signal, authorize: async () => ({ idToken: 'id', appCheckToken: 'check', expiresAt: Date.now() + 3600000 }) } satisfies ReadCredentials), stop = new AbortController(), streams: FakeStream[] = []
    ;(reader as unknown as { client: { close(): void } }).client.close()
    const client = () => ({ listen: () => { const stream = new FakeStream(() => now); streams.push(stream); return stream }, close: () => {},
      getChannel: () => ({ getConnectivityState: () => state, watchConnectivityState: (_from: number, _until: unknown, done: () => void) => { watchers.push(done) } }) })
    let made = client(); Object.defineProperty(reader, 'client', { get: () => made, set: () => { made = client() } })
    // The session's own rule for the list (session.ts chatsCurrent, link) and the window's for what it shows.
    let current = false, since: number | null = null
    const look = (): string => { const link = linkState(reachability.down, 'ready', current, true); if (link === 'ready') since = null; else since ??= Date.now(); return shownLink(link, since, Date.now()) }
    const events = { snapshot: () => {}, state: (said: string) => { current = said === 'ready'; look() }, reconnecting: () => { current = false; look() } }
    const wait = async (ms: number): Promise<string[]> => { const shown: string[] = []; for (let passed = 0; passed < ms; passed += 100) { mock.timers.tick(100); await flush(); shown.push(look()) }; return shown }
    try {
      if (way === 'the shared stream') reader.listenTargets(stop.signal).add(target, events, 100); else reader.watch(target, stop.signal, events, 100)
      await wait(6000); assert.equal(look(), 'ready')
      now = line; state = line === 'silent' ? connectivityState.CONNECTING : connectivityState.TRANSIENT_FAILURE
      if (cut === 'broken') for (const stream of streams.filter(one => !one.gone)) stream.emit('error', { code: status.UNAVAILABLE, details: 'read ECONNRESET' })
      for (const done of watchers.splice(0)) done()
      const shown = await wait(60000), first = shown.findIndex(link => link !== 'ready')
      // Let go, the old stream still stands: the new one has the 8 s a connection being made is given.
      const by = cut === 'let go' && line === 'silent' ? 9500 : 1500
      assert.ok(first >= 0 && (first + 1) * 100 <= by, `said after ${(first + 1) * 100} ms`); assert.ok(shown.slice(first).every(link => link !== 'ready'), 'and it stays said')
      now = 'up'; state = connectivityState.READY; for (const stream of streams) stream.answer(); const back = await wait(5000); assert.equal(back.at(-1), 'ready')
    } finally { stop.abort(); reader.close(); watchers = []; reachability.reached('firestore'); mock.timers.reset() }
  })
