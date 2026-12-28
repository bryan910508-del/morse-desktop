import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import { feedForwardJobs, forgetForwardJobsSignedOut } from '../../src/main/storage/forward-job-table'
import { executeForward } from '../../src/main/storage/forward-table'
import { forwardJobPartsTable, forwardJobsTable } from '../../src/main/storage/forward-job-protocol'

// 0.241.65's way back (reports/desktop/2026-12-25-stored-data-63-64-65.md): 0.241.63 does not know the forward jobs. Signed out there, it empties every table
// it knows — a forward's receipt with them — and the job stays. Opened by this version after another sign-in there, the job went on: what was let go with the
// sign-out was sent.
const me = 'RAk6me'
function db(): Database.Database {
  const value = new Database(':memory:')
  value.exec(`CREATE TABLE forward_receipts (operation_id TEXT PRIMARY KEY, request_digest TEXT NOT NULL, content_digest TEXT NOT NULL);
    CREATE TABLE intents (sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, chat_id TEXT NOT NULL, wire TEXT, digest TEXT NOT NULL, created_at REAL NOT NULL,
      state TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', upload TEXT, source BLOB, source_digest TEXT, upload_request_digest TEXT, forward_operation_id TEXT);
    CREATE TABLE upload_parts (intent_id TEXT NOT NULL, part_index INTEGER NOT NULL, descriptor TEXT NOT NULL, source BLOB NOT NULL, url TEXT, PRIMARY KEY(intent_id,part_index));`)
  value.exec(forwardJobsTable); value.exec(forwardJobPartsTable)
  return value
}
const source = { chatId: 'src1', messageId: 'm1', version: '1700000000:0' }
const forward = (value: Database.Database, id: string) => executeForward(value, me, { kind: 'enqueue-forward', text: '글', isSilent: false,
  request: { id, source, targets: Array.from({ length: 100 }, (_, i) => ({ chatId: `${id}c${i}`, messageId: `${id}n${i}` })) } } as never)
const count = (value: Database.Database, sql: string) => (value.prepare(sql).get() as { n: number }).n

test('a job left behind by an older version\'s sign-out is not sent: its receipt is gone', () => {
  const value = db()
  forward(value, 'op1')
  value.prepare("INSERT INTO forward_job_parts(operation_id,item_index,part_index,source) VALUES('op1',0,0,?)").run(Buffer.from('x'))
  value.exec('DELETE FROM intents; DELETE FROM upload_parts; DELETE FROM forward_receipts;')
  forgetForwardJobsSignedOut(value)
  assert.equal(feedForwardJobs(value, me), 0, 'nothing goes in')
  assert.equal(count(value, 'SELECT COUNT(*) AS n FROM forward_jobs'), 0)
  assert.equal(count(value, 'SELECT COUNT(*) AS n FROM forward_job_parts'), 0, 'its kept original with it')
})
test('a job whose receipt is there goes on, after an older version was open in between too', () => {
  const value = db()
  forward(value, 'op2')
  value.prepare("UPDATE intents SET state='sent',wire=NULL").run()
  forgetForwardJobsSignedOut(value)
  assert.equal(feedForwardJobs(value, me), 20, 'the twenty that waited in the job')
})
test('the store looks when it opens, before it feeds a job', () => {
  const worker = readFileSync('src/main/storage/delivery-worker.ts', 'utf8')
  const look = worker.indexOf('forgetForwardJobsSignedOut(db)'), feed = worker.indexOf('feedForwardJobs(db, uid)')
  assert.ok(look > 0 && look < feed)
})
