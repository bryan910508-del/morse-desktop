import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import { executeForward } from '../../src/main/storage/forward-table'
import { feedForwardJobs, forgetForwardJobs } from '../../src/main/storage/forward-job-table'
import { forwardJobPartsTable, forwardJobsTable } from '../../src/main/storage/forward-job-protocol'
import type { PreparedForwardMedia } from '../../src/main/storage/forward-media-protocol'

// Backlog #53 step 4-b, the gaps (review 11-29 12:5x): a media job copies its kept bytes into a chat's upload only while
// two of the forwards' copies hold theirs. Counted as «state 'uploading'», a copy whose upload failed for the network
// (upload-failed · upload-network, still waiting — outbox.ts waitingUpload) or that uploaded and waits to be sent
// (upload-ready leaves its parts until 'finish', delivery-worker.ts) left room for two more each time anything else was
// sent, so the bytes were copied again and again while the network was down. The worker fed jobs only after a copy left
// the queue, so a job whose copies had all gone when the app was closed (between a 'finish' and its feed) waited for
// ever; and a purge's two lists named the job tables by hand.
const me = 'RAk6me'
function db(): Database.Database {
  const value = new Database(':memory:')
  value.exec(`CREATE TABLE forward_receipts (operation_id TEXT PRIMARY KEY, request_digest TEXT NOT NULL, content_digest TEXT NOT NULL);
    CREATE TABLE intents (sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, chat_id TEXT NOT NULL, wire TEXT, digest TEXT NOT NULL, created_at REAL NOT NULL,
      state TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', upload TEXT, source BLOB, source_digest TEXT, upload_request_digest TEXT, forward_operation_id TEXT);
    CREATE TABLE upload_parts (intent_id TEXT NOT NULL, part_index INTEGER NOT NULL, descriptor TEXT NOT NULL, source BLOB NOT NULL, url TEXT, PRIMARY KEY(intent_id,part_index));`)
  value.exec(forwardJobsTable)
  value.exec(forwardJobPartsTable)
  return value
}
const png = (seed: number): Uint8Array => new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), Buffer.alloc(64, seed)]))
const photo = (bytes: Uint8Array): PreparedForwardMedia => ({ kind: 'image', metadata: { mediaWidthPx: 800, mediaHeightPx: 600 }, caption: '', isSilent: false, blind: false,
  parts: [{ name: 'a.png', contentType: 'image/png', extension: 'png', sha256: createHash('sha256').update(bytes).digest('hex'), md5: createHash('md5').update(bytes).digest('base64'), bytes }] })
const source = { chatId: 'src', messageId: 'orig', version: '1:1' }
const chats = (count: number) => Array.from({ length: count }, (_, i) => ({ chatId: `c${String(i).padStart(2, '0')}`, messageId: `m${String(i).padStart(2, '0')}` }))
const count = (value: Database.Database, sql: string) => (value.prepare(sql).get() as { n: number }).n
const pending = (value: Database.Database) => count(value, 'SELECT COUNT(*) AS n FROM intents WHERE wire IS NOT NULL')
// Something else in the queue is sent (a text of another chat): the worker feeds after it.
const otherSent = (value: Database.Database, id: string) => {
  value.prepare("INSERT INTO intents(id,chat_id,wire,digest,created_at,state) VALUES(?,'x','{}','',0,'queued')").run(id)
  value.prepare("UPDATE intents SET state='done',wire=NULL WHERE id=?").run(id)
  feedForwardJobs(value, me)
}
const forward = (value: Database.Database) => executeForward(value, me, { kind: 'enqueue-forward-media', request: { id: 'op', source, targets: chats(30) }, media: photo(png(1)) })

test('two copies whose upload failed for the network still hold their bytes: what else is sent brings no more copies of them', () => {
  const value = db()
  forward(value)
  value.prepare("UPDATE intents SET state='upload-failed',reason='upload-network' WHERE id IN ('m00','m01')").run()
  for (let turn = 0; turn < 5; turn++) otherSent(value, `x${turn}`)
  assert.equal(pending(value), 2)
  assert.equal(count(value, 'SELECT COUNT(*) AS n FROM upload_parts'), 2, 'two copies of the bytes, not two more each time')
})

test('a copy uploaded and waiting to be sent still holds its bytes; the next chat\'s copy comes in when it is sent', () => {
  const value = db()
  forward(value)
  value.prepare("UPDATE intents SET state='queued' WHERE id='m00'").run()
  otherSent(value, 'x0')
  assert.equal(count(value, 'SELECT COUNT(*) AS n FROM upload_parts'), 2)
  value.prepare("DELETE FROM upload_parts WHERE intent_id='m00'").run()
  value.prepare("UPDATE intents SET state='done',wire=NULL WHERE id='m00'").run()
  feedForwardJobs(value, me)
  assert.deepEqual((value.prepare('SELECT chat_id FROM intents WHERE wire IS NOT NULL ORDER BY sequence').all() as { chat_id: string }[]).map(row => row.chat_id), ['c01', 'c02'])
})

test('opened again with a job whose copies all went before it was fed, the worker feeds it', () => {
  const value = db()
  forward(value)
  for (const id of ['m00', 'm01']) { value.prepare('DELETE FROM upload_parts WHERE intent_id=?').run(id); value.prepare("UPDATE intents SET state='done',wire=NULL WHERE id=?").run(id) }
  assert.equal(pending(value), 0, 'closed between the finish and its feed')
  feedForwardJobs(value, me)
  assert.equal(pending(value), 2)
  const worker = readFileSync('src/main/storage/delivery-worker.ts', 'utf8')
  assert.match(worker, /db\.pragma\('user_version = \d+'\)\n\}\)\(\)\n(?:\/\/[^\n]*\n)*try \{ feedForwardJobs\(db, uid\) \} catch \{/, 'once the tables are made, before the first command; a job it cannot feed does not stop the opening')
})

test('a purge or another account forgets every job and its kept bytes, in one place', () => {
  const value = db()
  forward(value)
  assert.equal(count(value, 'SELECT COUNT(*) AS n FROM forward_job_parts'), 1)
  forgetForwardJobs(value)
  assert.equal(count(value, 'SELECT COUNT(*) AS n FROM forward_jobs'), 0)
  assert.equal(count(value, 'SELECT COUNT(*) AS n FROM forward_job_parts'), 0)
  const worker = readFileSync('src/main/storage/delivery-worker.ts', 'utf8')
  assert.equal(worker.match(/forgetForwardJobs\(db\)/g)?.length, 2, 'the owner change and the purge')
  assert.doesNotMatch(worker, /DELETE FROM forward_job/, 'the job tables are named only there')
})

test('the words: a forward kept as one job counts its originals once, not by chat; the queue\'s 100 is not the reason', () => {
  const outbox = readFileSync('src/main/messaging/outbox.ts', 'utf8')
  const kept = /tr\('보내는 중인 첨부와 전달 원본은 합쳐서 250 MB까지 보관할 수 있습니다\. 보내는 중인 것이 끝난 뒤 다시 전달해 주세요\.'\)/g
  assert.equal(outbox.match(kept)?.length, 2, 'a media forward and a forward of several messages')
  const media = readFileSync('src/main/media/forward-media.ts', 'utf8')
  assert.equal(media.match(/copies === 1 \? tr\('전달할 원본 합계가 250 MB를 넘습니다\. 더 적은 메시지를 전달해 주세요\.'\) : tr\('대상별 원본 합계가 250 MB를 넘습니다\./g)?.length, 2)
})
