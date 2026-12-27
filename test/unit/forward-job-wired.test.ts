import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import { executeForward } from '../../src/main/storage/forward-table'
import { executeForwardTexts } from '../../src/main/storage/forward-text-batch-table'
import { forwardJobsTable } from '../../src/main/storage/forward-job-protocol'

// Backlog #53 step 2 (reports/desktop/2026-11-27-forward-cap-lift.md §7): the two text forwards go as forward jobs — the
// copies chat by chat as the queue has room (at most 80 of a job's waiting), each copy's wire byte for byte what the path
// wrote before, the operation's receipt as before; the worker feeds the next after every command that frees the queue.
const me = 'RAk6me'
function db(): Database.Database {
  const value = new Database(':memory:')
  value.exec(`CREATE TABLE forward_receipts (operation_id TEXT PRIMARY KEY, request_digest TEXT NOT NULL, content_digest TEXT NOT NULL);
    CREATE TABLE intents (sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, chat_id TEXT NOT NULL, wire TEXT, digest TEXT NOT NULL, created_at REAL NOT NULL,
      state TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', upload TEXT, source BLOB, source_digest TEXT, upload_request_digest TEXT, forward_operation_id TEXT);`)
  value.exec(forwardJobsTable)
  return value
}
const rows = (value: Database.Database) => (value.prepare('SELECT wire FROM intents WHERE wire IS NOT NULL ORDER BY sequence').all() as { wire: string }[]).map(row => JSON.parse(row.wire) as Record<string, unknown>)
const next = (value: Database.Database, id: string) => (value.prepare('SELECT next FROM forward_jobs WHERE operation_id=?').get(id) as { next: number } | undefined)?.next
const source = { chatId: 'src1', messageId: 'm1', version: '1700000000:0' }

test('one message to a hundred chats: eighty wait, the job holds twenty; a copy is what it was', () => {
  const value = db()
  const targets = Array.from({ length: 100 }, (_, i) => ({ chatId: `c${i}`, messageId: `n${i}` }))
  executeForward(value, me, { kind: 'enqueue-forward', request: { id: 'op1', source, targets }, text: '글', isSilent: false } as never)
  const copies = rows(value)
  assert.equal(copies.length, 80)
  assert.equal(next(value, 'op1'), 80)
  assert.deepEqual(copies[0], { id: 'n0', chatId: 'c0', senderId: me, type: 'text', text: '글', isSilent: false, isEncrypted: false, protocolVersion: 3,
    isForwarded: true, forwardSource: { kind: 'chat', roomId: 'src1', messageId: 'm1' } })
  assert.deepEqual(Object.keys(copies[0]!), ['id', 'chatId', 'senderId', 'type', 'text', 'isSilent', 'isEncrypted', 'protocolVersion', 'isForwarded', 'forwardSource'], 'the same bytes, the same order')
  assert.equal(executeForward(value, me, { kind: 'forward-known', request: { id: 'op1', source, targets } } as never), true)
})

test('two messages to fifty chats: the batch goes chat by chat, each the person\'s own text', () => {
  const value = db()
  const sources = [source, { ...source, messageId: 'm2' }]
  const targets = Array.from({ length: 50 }, (_, i) => ({ chatId: `c${i}`, messageIds: [`a${i}`, `b${i}`] }))
  executeForwardTexts(value, me, { kind: 'enqueue-forward-texts', request: { id: 'op2', sources, targets }, content: [{ text: '하나', isSilent: false }, { text: '둘', isSilent: true }] } as never)
  const copies = rows(value)
  assert.equal(copies.length, 80)
  assert.deepEqual(copies.slice(0, 2).map(copy => [copy.chatId, copy.text, copy.isSilent, 'isForwarded' in copy]), [['c0', '하나', false, false], ['c0', '둘', true, false]])
  assert.equal(next(value, 'op2'), 80)
})

test('the worker makes the table and feeds a job after a copy is sent, let go or its chat is gone', () => {
  const worker = readFileSync('src/main/storage/delivery-worker.ts', 'utf8')
  assert.match(worker, /\$\{forwardJobsTable\};/)
  // #53 step 4-b: a copy's bytes go only with 'finish' (or its chat), so an upload done frees nothing (forward-job-resume).
  assert.match(worker, /const freesQueue = new Set<string>\(\['finish', 'prune', 'discussion-leave-work'\]\)/)
  assert.match(worker, /const value=execute\(request\.command\)\n(?:\s*\/\/[^\n]*\n)*\s*if \(freesQueue\.has\(request\.command\.kind\)\) feedForwardJobs\(db, uid\)/)
  assert.equal(worker.match(/DELETE FROM forward_receipts; /g)?.length, 2)
  assert.equal(worker.match(/forgetForwardJobs\(db\)/g)?.length, 2, 'a purge forgets the jobs too')
})
