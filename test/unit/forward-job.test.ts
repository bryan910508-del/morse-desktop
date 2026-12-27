import assert from 'node:assert/strict'
import { test } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import { forwardJobRoom, forwardJobsTable, maxForwardJobTargets } from '../../src/main/storage/forward-job-protocol'
import { maxQueuedMessages } from '../../src/shared/delivery'

// Backlog #53, step 1 (reports/desktop/2026-11-27-forward-cap-lift.md §5): red — what the job does once wired in. A forward
// names any number of chats (tdesktop share_box.cpp:1593-1600, Android d80f9d73); its copies go into the device queue chat
// by chat (tdesktop apiwrap.cpp:4003-4050, one request per chat), never more than forwardJobRoom at a time, so the queue
// stays at most 100 long — what one send costs — and keeps room for what the person writes meanwhile.
// The storage module (forward-job-table.ts) comes in step 2; until then this test is red by design.
type Table = {
  executeForwardJob(db: Database.Database, uid: string, command: unknown): unknown
  feedForwardJobs(db: Database.Database, uid: string): number
}
const load = async (): Promise<Table> => {
  const module = await import('../../src/main/storage/forward-job-table' as string).catch(() => null) as Partial<Table> | null
  assert.ok(module && typeof module.executeForwardJob === 'function' && typeof module.feedForwardJobs === 'function', 'forward-job-table.ts executeForwardJob · feedForwardJobs')
  return module as Table
}
const me = 'RAk6me'
function db(): Database.Database {
  const value = new Database(':memory:')
  value.exec(`CREATE TABLE forward_receipts (operation_id TEXT PRIMARY KEY, request_digest TEXT NOT NULL, content_digest TEXT NOT NULL);
    CREATE TABLE intents (sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, chat_id TEXT NOT NULL, wire TEXT, digest TEXT NOT NULL, created_at REAL NOT NULL,
      state TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', upload TEXT, source BLOB, source_digest TEXT, upload_request_digest TEXT, forward_operation_id TEXT);`)
  value.exec(forwardJobsTable)
  return value
}
const source = { chatId: 'src1', messageId: 'm1', version: '1700000000:0' }
const chats = (n: number) => Array.from({ length: n }, (_, i) => ({ chatId: `c${i}`, messageIds: [`n${i}`] }))
const queued = (value: Database.Database): string[] => (value.prepare('SELECT chat_id FROM intents ORDER BY sequence').all() as { chat_id: string }[]).map(row => row.chat_id)
const command = (n: number, id = 'op1') => ({ kind: 'enqueue-forward-job', request: { id, sources: [source], targets: chats(n) }, content: { kind: 'texts', items: [{ text: '글', isSilent: false }] } })

test('the shape: a job names up to ten thousand chats; its copies take at most eighty of the queue\'s hundred', () => {
  assert.equal(maxForwardJobTargets, 10_000)
  assert.equal(forwardJobRoom, 80)
  assert.equal(maxQueuedMessages, 100)
  const value = db()
  assert.deepEqual((value.pragma('table_info(forward_jobs)') as { name: string }[]).map(column => column.name), ['operation_id', 'content', 'targets', 'next', 'created_at'])
})

test('one message to 150 chats: 80 copies wait, in the chats\' order; the job keeps the rest', async () => {
  const { executeForwardJob } = await load()
  const value = db()
  executeForwardJob(value, me, command(150))
  assert.deepEqual(queued(value), chats(80).map(chat => chat.chatId))
  const job = value.prepare('SELECT next FROM forward_jobs WHERE operation_id=?').get('op1') as { next: number }
  assert.equal(job.next, 80)
  // Pressed again: the same job, nothing more queued.
  executeForwardJob(value, me, command(150))
  assert.equal(queued(value).length, 80)
})

test('as copies go, the job feeds the next chats; done, it goes', async () => {
  const { executeForwardJob, feedForwardJobs } = await load()
  const value = db()
  executeForwardJob(value, me, command(150))
  value.prepare("DELETE FROM intents WHERE chat_id IN (SELECT chat_id FROM intents ORDER BY sequence LIMIT 30)").run()
  assert.equal(feedForwardJobs(value, me), 30)
  assert.deepEqual(queued(value), chats(110).slice(30).map(chat => chat.chatId))
  value.prepare('DELETE FROM intents').run()
  assert.equal(feedForwardJobs(value, me), 40)
  assert.equal(value.prepare('SELECT COUNT(*) AS n FROM forward_jobs').get() && (value.prepare('SELECT COUNT(*) AS n FROM forward_jobs').get() as { n: number }).n, 0, 'every chat fed: the job goes')
})

test('what the person writes still finds room while a job waits', async () => {
  const { executeForwardJob, feedForwardJobs } = await load()
  const value = db()
  executeForwardJob(value, me, command(500))
  for (let i = 0; i < 20; i++) value.prepare("INSERT INTO intents(id,chat_id,wire,digest,created_at,state) VALUES(?,?,?,?,?,'queued')").run(`typed${i}`, 'mine', '{}', 'd', 1)
  assert.equal(queued(value).length, maxQueuedMessages, 'eighty copies and twenty written')
  assert.equal(feedForwardJobs(value, me), 0, 'a full queue takes nothing more of the job')
})
