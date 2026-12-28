import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { test, type TestContext } from 'node:test'
import { OutboxPump } from '../../src/main/messaging/outbox'
import { ReadSync } from '../../src/main/messaging/read-sync'
import type { StoredIntent } from '../../src/main/storage/delivery-protocol'
import type { StoredReadReceipt } from '../../src/shared/read-receipts'
import type { UploadDescriptor } from '../../src/main/storage/upload-protocol'

// The connection is back (network/reachability.ts): reactions, votes, posts, comments and inquiry messages forgot their waits (047e2f7), but a
// photo's upload and a read did not — after half a minute without a line they sat out up to a minute more on a line that worked. tdesktop starts
// every session again when the system says the network is there, its wait forgotten (session_private.cpp restartNow), and resends all of it.
// The real queue and the real upload; the clock is moved by hand, the queue's own timers are not (a wait of 32 s would be 32 s of test).
const bytes = Buffer.from('a small picture'), photo = { id: 'up1', name: 'p.jpg', kind: 'image', size: bytes.length, chatId: 'c1', contentType: 'image/jpeg', path: 'chat_media/c1/me/up1.jpg',
  sha256: createHash('sha256').update(bytes).digest('hex'), md5: createHash('md5').update(bytes).digest('base64'), session: null } as UploadDescriptor
const until = async (ready: () => boolean, what: string): Promise<void> => { const began = performance.now(); while (!ready()) { if (performance.now() - began > 15000) throw new Error(what); await new Promise(resolve => setTimeout(resolve, 2)) } }
const quiet = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 120))
function clock(t: TestContext) { const real = Date.now; let ahead = 0; Date.now = () => real() + ahead; t.after(() => { Date.now = real }); return { on: (ms: number) => { ahead += ms } } }

function uploads(t: TestContext, answer: () => Response) {
  const real = globalThis.fetch, state = { prepares: 0 }; t.after(() => { globalThis.fetch = real })
  globalThis.fetch = (async (url: string) => { if (String(url).includes('prepareMorseChatMedia')) state.prepares++; return answer() }) as typeof fetch
  const auth = { signal: new AbortController().signal, storageScope: 's:1', authorize: async () => ({ idToken: 'i', appCheckToken: 'a', expiresAt: Date.now() + 3600000 }), sender: { ready: true, send: async () => ({}) } }
  const dialogs = new Map([['c1', { id: 'c1', kind: 'direct', participantUids: ['me', 'you'], composeAccess: true, canSend: true }]]), rows: StoredIntent[] = []
  const pump = new OutboxPump('me', '/nowhere', auth as never, new Promise<void>(() => {}), () => ({ ready: true, dialogs, reader: { query: async () => [] } }) as never, () => {}, () => {})
  const inner = pump as unknown as Record<string, unknown> & { kick(): void; retryAt: Map<string, { at: number }> }
  inner.opening = Promise.resolve(); inner.initialized = true
  inner.repository = { async call(command: { kind: string; id: string; state: StoredIntent['state']; reason: string }) {
    const row = rows.find(item => item.id === command.id)
    if (command.kind === 'list') return rows.map(item => ({ ...item }))
    if (command.kind === 'upload-source') return new Uint8Array(bytes)
    if (command.kind === 'state' && row) { row.state = command.state; row.reason = command.reason }
    return []
  }, close: async () => {} }
  rows.push({ id: 'm1', chatId: 'c1', sequence: 1, state: 'uploading', reason: '', createdAt: 1, parts: [{ index: 0, upload: photo }], wire: { id: 'm1', chatId: 'c1', senderId: 'me', type: 'image' } } as unknown as StoredIntent)
  t.after(() => pump.close(false))
  const failed = (): boolean => rows[0]!.state === 'upload-failed' && inner.retryAt.has('m1')
  return { state, inner, failed, wait: () => inner.retryAt.get('m1')!.at - Date.now(), back: () => (pump as unknown as { retryNow?(): void }).retryNow?.() }
}
const cut = (): never => { throw Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }) }) }

test('a photo whose upload failed five times goes at once when the connection is back', async t => {
  const time = clock(t), q = uploads(t, cut); q.inner.kick()
  for (let nth = 1; nth <= 5; nth++) { await until(() => q.state.prepares === nth && q.failed(), `try ${nth}`); if (nth < 5) { time.on(q.wait() + 1); q.inner.kick() } }
  assert.ok(q.wait() > 25000, `the fifth wait is ${q.wait()} ms`)
  time.on(3000); q.back(); await until(() => q.state.prepares === 6, 'it goes on the line that works')
  // A line that says it is back and is not: the wait starts over, it is not gone — no try sooner than 2 s after the last.
  await until(q.failed, 'try 6'); q.back(); q.back(); await quiet(); assert.equal(q.state.prepares, 6)
  time.on(2001); q.back(); await until(() => q.state.prepares === 7, 'two seconds later')
})

test('a wait the server gave is kept: the connection coming back does not end it', async t => {
  const time = clock(t), q = uploads(t, () => new Response(JSON.stringify({ error: { status: 'RESOURCE_EXHAUSTED', message: 'wait', details: { reason: 'FLOOD_WAIT', retryAfterSec: 30 } } }), { status: 429 }))
  q.inner.kick(); await until(() => q.state.prepares === 1 && q.failed(), 'told to wait')
  time.on(5000); q.back(); await quiet(); assert.equal(q.state.prepares, 1); assert.ok(q.wait() > 20000)
  time.on(26000); q.inner.kick(); await until(() => q.state.prepares === 2, 'after the time it was told')
})

test('a read that could not be sent goes at once when the connection is back', async t => {
  const time = clock(t), dialog = { summary: { id: 'c1', kind: 'direct', participantUids: ['me', 'you'], readPositions: {}, unreadCount: 1 }, cutoff: null }
  let reads = 0, line = false; const row = { chatId: 'c1', observed: { seconds: '10', nanos: 0, id: 'm1' }, pending: true, reason: '' } as unknown as StoredReadReceipt
  const sync = new ReadSync('me', { signal: new AbortController().signal, sender: { ready: true, markRead: async () => { reads++; if (!line) throw new Error('no line'); return { cursor: { at: 10000, id: 'm1' } } } } } as never,
    (async (command: { kind: string }) => { if (command.kind === 'read-confirm') row.pending = false; return command.kind === 'read-list' ? [{ ...row }] : null }) as never,
    () => ({ ready: true, foreground: true, dialogs: new Map([['c1', dialog]]) }) as never, () => {})
  const inner = sync as unknown as { kick(): void; retry: Map<string, { at: number }>; retryNow?(): void }; t.after(() => sync.close())
  const wait = (): number => (inner.retry.get('c1')?.at ?? 0) - Date.now()
  inner.kick(); for (let nth = 1; nth <= 4; nth++) { await until(() => reads === nth && wait() > 0, `try ${nth}`); if (nth < 4) { time.on(wait() + 1); inner.kick() } }
  assert.ok(wait() > 14000, `${wait()}`); line = true
  inner.retryNow?.(); await until(() => !row.pending, 'the read goes'); assert.equal(reads, 5)
})

test('the session tells both of them', () => {
  const back = /this\.stopReachability = reachability\.subscribe\(\(\) => \{([\s\S]+?)\n    \}\)/.exec(readFileSync('src/main/accounts/session.ts', 'utf8'))![1]!
  assert.match(back, /this\.delivery\.retryNow\(\)/); assert.match(back, /this\.reads\.retryNow\(\)/)
})
