import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test, type TestContext } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import * as outbox from '../../src/main/messaging/outbox'
import * as sent from '../../src/main/storage/sent-times'
import { pageRetryWait } from '../../src/renderer/src/history/page-retry'
import type { StoredIntent } from '../../src/main/storage/delivery-protocol'
import type { SendWire } from '../../src/shared/model'

// #442 D3 · D4 · D5 (review 12-20 19:0x; reports/review/2026-12-20-0107-fixes-recheck.md).
const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)), me = 'RAk6me'
const until = async (ready: () => boolean, what: string): Promise<void> => { const end = Date.now() + 6000; while (!ready()) { if (Date.now() > end) throw new Error(`not seen: ${what}`); await sleep(5) } }
// One run of the app over the device's own store: the queue as it is, and the times of what went.
function run(t: TestContext, rows: StoredIntent[], db: Database.Database) {
  const went: string[] = [], dialogs = new Map<string, unknown>(rows.map(row => [row.chatId, { id: row.chatId, kind: 'group', participantUids: [me], composeAccess: true, canSend: true }]))
  const auth = { signal: new AbortController().signal, storageScope: 'test', sender: { ready: true, send: async (wire: SendWire) => { await sleep(0); went.push(wire.id); return { id: wire.id, chatId: wire.chatId, senderId: me, createdAt: 1, alreadyExisted: false } } } }
  const pump = new outbox.OutboxPump(me, '/nowhere', auth as never, new Promise<void>(() => {}), () => ({ ready: true, dialogs, reader: { query: async () => [] } }) as never, () => {}, () => {})
  const inner = pump as unknown as Record<string, unknown> & { kick(): void }, at = (id: string) => rows.findIndex(row => row.id === id)
  inner.opening = Promise.resolve(); inner.initialized = true
  inner.repository = { async call(command: { kind: string; id: string; state: StoredIntent['state']; reason: string }) {
    const row = rows[at(command.id)]
    switch (command.kind) {
      case 'list': return rows.map(item => ({ ...item }))
      case 'sent-times': return sent.sentTimes(db, Date.now())
      case 'claim': if (row?.state !== 'queued') return false; row.state = 'uncertain'; sent.markSent(db, row.id, Date.now()); return true
      case 'state': if (row) { row.state = command.state; row.reason = command.reason } return null
      case 'finish': if (row) rows.splice(at(command.id), 1); return null
      default: return []
    } }, close: async () => {} }
  t.after(() => pump.close(false)); inner.kick()
  return { went, pump }
}
const store = (): Database.Database => { const db = new Database(':memory:'); db.exec(sent.sentTimesTable); return db }
const copies = (n: number): StoredIntent[] => Array.from({ length: n }, (_, i) => ({ id: `c${i}`, chatId: `r${i}`, sequence: i + 1, state: 'queued', reason: '', createdAt: i, forwardOperationId: 'op', wire: { id: `c${i}`, chatId: `r${i}`, senderId: me, type: 'text', text: 'x' } }) as unknown as StoredIntent)

test('D3: what went in the minute before a restart is counted after it', async t => {
  const rows = copies(100), db = store(), first = run(t, rows, db); await until(() => first.went.length >= 75, 'seventy-five'); await sleep(60); await first.pump.close(false)
  const again = run(t, rows, db); await sleep(300); assert.equal(first.went.length + again.went.length, 75)
})
test('D3: the device keeps a minute of it, and not what never left; the worker does so as it claims and releases', () => {
  const db = store(), now = 10_000_000; sent.markSent(db, 'old', now - 61_000); sent.markSent(db, 'a', now - 1000); sent.markSent(db, 'b', now); sent.forgetSent(db, 'b')
  assert.deepEqual(sent.sentTimes(db, now), [now - 1000]); assert.equal((db.prepare('SELECT COUNT(*) AS n FROM sent_times').get() as { n: number }).n, 1)
  const worker = readFileSync('src/main/storage/delivery-worker.ts', 'utf8')
  assert.match(worker, /case 'claim':[^]{0,400}markSent\(db, command\.id, Date\.now\(\)\)/); assert.match(worker, /case 'release-unemitted':[^]{0,500}forgetSent\(db, /); assert.match(worker, /case 'sent-times': return sentTimes\(db, Date\.now\(\)\)/)
})
test('D4: a clock set back an hour does not hold the sends for that hour', async t => {
  const db = store(); for (let i = 0; i < 80; i++) sent.markSent(db, `s${i}`, Date.now() + 3_600_000)
  const q = run(t, copies(3), db); await until(() => q.went.length === 3, 'three'); const inner = q.pump as unknown as { sentAt: number[]; kick(): void }
  inner.sentAt = Array.from({ length: 80 }, () => Date.now() + 3_600_000); assert.deepEqual(outbox.lastMinute(inner.sentAt, Date.now()), [])
})
test('D5: the room asks again for a page that fails after 3, 6, 12 … seconds, a minute at most; a person\'s scroll after three', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6, 50].map(pageRetryWait), [3000, 6000, 12000, 24000, 48000, 60000, 60000])
  const view = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(view, /performance\.now\(\) < Math\.max\(pageRetryAt\.current, itself \? pageAskAt\.current : 0\)/); assert.match(view, /pageRetryWait\(\+\+pageFails\.current\); pageAskAt\.current = performance\.now\(\) \+ wait/); assert.match(view, /pageFails\.current = 0/)
})
