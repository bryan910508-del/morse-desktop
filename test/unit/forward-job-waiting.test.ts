import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import * as jobs from '../../src/main/storage/forward-job-table'
import { forwardJobsTable } from '../../src/main/storage/forward-job-protocol'

// Backlog #53 step 3 (reports/desktop/2026-11-27-forward-cap-lift.md §7): a chat whose copy of a forward job is not in the
// queue yet shows it as Telegram shows a message not sent yet — the clock, in the room, from the moment it was forwarded
// (tdesktop puts every chat's copy in its history at once, apiwrap.cpp:4003-4050, and sends them as mtproto lets it). Those
// rows are for the room's window only: the drain never sees them, so one send's cost stays the queue's. «취소» on one lets
// it go from the job, and the job's next copies keep their places.
const me = 'RAk6me'
type Waiting = { id: string; chatId: string; state: string; text: string; jobWaiting?: true; forwarded: boolean; forwardOperationId?: string; sequence: number }
const take = <T>(name: string): T => { const value = (jobs as Record<string, unknown>)[name]; assert.equal(typeof value, 'function', name); return value as T }
function db(): Database.Database {
  const value = new Database(':memory:')
  value.exec(`CREATE TABLE forward_receipts (operation_id TEXT PRIMARY KEY, request_digest TEXT NOT NULL, content_digest TEXT NOT NULL);
    CREATE TABLE intents (sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, chat_id TEXT NOT NULL, wire TEXT, digest TEXT NOT NULL, created_at REAL NOT NULL,
      state TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', upload TEXT, source BLOB, source_digest TEXT, upload_request_digest TEXT, forward_operation_id TEXT);`)
  value.exec(forwardJobsTable)
  return value
}
const source = { chatId: 'src1', messageId: 'm1', version: '1700000000:0' }
const forward = (n: number) => ({ kind: 'enqueue-forward-job', request: { id: 'op1', sources: [source], targets: Array.from({ length: n }, (_, i) => ({ chatId: `c${i}`, messageIds: [`n${i}`] })) },
  content: { kind: 'texts', items: [{ text: '글', isSilent: false, forwarded: { isForwarded: true, forwardSource: { kind: 'chat', roomId: 'src1', messageId: 'm1' } } }] } })

test('a chat whose copy waits in the job shows it, the clock, after the room\'s queued rows', () => {
  const waiting = take<(db: Database.Database, uid: string, chatId: string) => Waiting[]>('forwardJobWaiting')
  const value = db()
  jobs.executeForwardJob(value, me, forward(100) as never)
  assert.deepEqual(waiting(value, me, 'c5'), [], 'fed already: the real row shows it')
  const rows = waiting(value, me, 'c90')
  assert.equal(rows.length, 1)
  assert.deepEqual([rows[0]!.id, rows[0]!.chatId, rows[0]!.state, rows[0]!.text, rows[0]!.jobWaiting, rows[0]!.forwarded, rows[0]!.forwardOperationId], ['n90', 'c90', 'queued', '글', true, true, 'op1'])
  assert.ok(rows[0]!.sequence > Number.MAX_SAFE_INTEGER / 2, 'after every real row')
})

test('«취소» on a waiting copy lets it go; the job\'s other copies keep their places', () => {
  const waiting = take<(db: Database.Database, uid: string, chatId: string) => Waiting[]>('forwardJobWaiting')
  const drop = take<(db: Database.Database, chatId: string, id: string) => boolean>('dropForwardJobCopy')
  const value = db()
  jobs.executeForwardJob(value, me, forward(100) as never)
  assert.equal(drop(value, 'c90', 'n90'), true)
  assert.deepEqual(waiting(value, me, 'c90'), [])
  assert.equal(drop(value, 'c90', 'n90'), false, 'gone already')
  assert.equal(drop(value, 'c5', 'n5'), false, 'a copy in the queue is cancelled there, not here')
  value.prepare('DELETE FROM intents').run()
  jobs.feedForwardJobs(value, me)
  const fed = (value.prepare('SELECT id FROM intents ORDER BY sequence').all() as { id: string }[]).map(row => row.id)
  assert.deepEqual(fed, Array.from({ length: 20 }, (_, i) => `n${80 + i}`).filter(id => id !== 'n90'), 'the one let go is skipped; the rest go in order')
})

test('the room\'s window gets the waiting rows; the drain does not; «취소» reaches the job', () => {
  const outbox = readFileSync('src/main/messaging/outbox.ts', 'utf8'), worker = readFileSync('src/main/storage/delivery-worker.ts', 'utf8')
  assert.match(worker, /case 'forward-job-waiting': return forwardJobWaiting\(db, uid, identifier\(command\.chatId\)\)/)
  assert.match(worker, /case 'forward-job-drop': return dropForwardJobCopy\(db, identifier\(command\.chatId\), identifier\(command\.id\)\)/)
  const publish = outbox.slice(outbox.indexOf('  private async publish(): Promise<void> {'), outbox.indexOf('  private chatSends = new Map'))
  assert.match(publish, /for \(const chatId of this\.views\) this\.changed\(chatId, this\.frame\(chatId, rows\.concat\(await this\.jobWaiting\(chatId\)\), revision\)\)/)
  const drain = outbox.slice(outbox.indexOf('  private async drain('), outbox.indexOf('  private startUpload('))
  assert.doesNotMatch(drain, /jobWaiting|forward-job-waiting/)
  assert.match(outbox, /if \(!row\) \{ if \(await this\.store<boolean>\(\{ kind: 'forward-job-drop', chatId, id \}\)\) \{ void this\.publish\(\) \} return \}/)
  assert.match(outbox, /row\.jobWaiting \? tr\('전달 차례를 기다리는 중'\)/)
})
