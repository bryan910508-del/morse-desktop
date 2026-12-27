import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import { executeForward } from '../../src/main/storage/forward-table'
import { executeForwardBatch } from '../../src/main/storage/forward-batch-table'
import { dropForwardJobCopy, feedForwardJobs, forwardJobWaiting } from '../../src/main/storage/forward-job-table'
import { forwardJobPartsTable, forwardJobsTable, forwardJobUploads } from '../../src/main/storage/forward-job-protocol'
import type { PreparedForwardMedia } from '../../src/main/storage/forward-media-protocol'
import { storageBucket } from '../../src/main/media/media-document'

// Backlog #53 step 4-b (reports/desktop/2026-11-27-forward-cap-lift.md §8, review 11-29 11:2x «권장대로»): a media forward
// and a forward of several messages go as a forward job too. The original is kept once for the job, not once per chat
// (insertForwardMedia copied every part into upload_parts for every chat, and counted 250 MB as chats × size); a chat's
// copy takes its own upload only when its turn comes, at most two waiting to upload at a time (the outbox uploads one at a
// time). A copy with nothing to upload — a sticker reference, a medium the server shared with that chat — goes as before.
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
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const md5 = (bytes: Uint8Array) => createHash('md5').update(bytes).digest('base64')
const png = (seed: number, size = 64): Uint8Array => new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), Buffer.alloc(size, seed)]))
const photo = (bytes: Uint8Array, shared?: PreparedForwardMedia['shared']): PreparedForwardMedia => ({ kind: 'image', metadata: { mediaWidthPx: 800, mediaHeightPx: 600 }, caption: '글귀', isSilent: false, blind: false,
  parts: [{ name: 'a.png', contentType: 'image/png', extension: 'png', sha256: sha(bytes), md5: md5(bytes), bytes }], ...(shared ? { shared } : {}) })
const file = (bytes: Uint8Array): PreparedForwardMedia => ({ kind: 'file', metadata: {}, caption: '', isSilent: false, blind: false,
  parts: [{ name: '문서.bin', contentType: 'application/octet-stream', extension: 'bin', sha256: sha(bytes), md5: md5(bytes), bytes }] })
const source = { chatId: 'src', messageId: 'orig', version: '1:1' }
const chats = (count: number) => Array.from({ length: count }, (_, i) => ({ chatId: `c${String(i).padStart(2, '0')}`, messageId: `m${String(i).padStart(2, '0')}` }))
const queue = (value: Database.Database) => value.prepare('SELECT id,chat_id,state FROM intents WHERE wire IS NOT NULL ORDER BY sequence').all() as { id: string; chat_id: string; state: string }[]
const count = (value: Database.Database, sql: string) => (value.prepare(sql).get() as { n: number }).n
// What the worker's 'finish' does to a copy that went, then the feed it runs after it (delivery-worker.ts freesQueue).
const finish = (value: Database.Database, id: string) => {
  value.prepare('DELETE FROM upload_parts WHERE intent_id=?').run(id)
  value.prepare("UPDATE intents SET state='done',wire=NULL,upload=NULL,source=NULL WHERE id=?").run(id)
  feedForwardJobs(value, me)
}

test('a photo into thirty chats: its bytes are kept once; two copies wait to upload, each with its own parts; the rest wait in the job, in chat order', () => {
  const value = db(), bytes = png(1)
  executeForward(value, me, { kind: 'enqueue-forward-media', request: { id: 'op1', source, targets: chats(30) }, media: photo(bytes) })
  assert.equal(forwardJobUploads, 2)
  assert.deepEqual(queue(value).map(row => [row.chat_id, row.state]), [['c00', 'uploading'], ['c01', 'uploading']])
  assert.equal(count(value, 'SELECT COUNT(*) AS n FROM upload_parts'), 2, 'a copy of the bytes for each copy waiting to upload only')
  assert.equal(count(value, 'SELECT COUNT(*) AS n FROM forward_job_parts'), 1)
  assert.equal(count(value, 'SELECT COALESCE(SUM(length(source)),0) AS n FROM forward_job_parts'), bytes.length)
  const descriptor = JSON.parse((value.prepare("SELECT descriptor FROM upload_parts WHERE intent_id='m01'").get() as { descriptor: string }).descriptor) as Record<string, unknown>
  assert.equal(descriptor.path, 'chat_media/c01/m01.png', 'each chat\'s own upload path, as before')
  const waiting = forwardJobWaiting(value, me, 'c29')
  assert.equal(waiting.length, 1)
  assert.equal(waiting[0]!.wire.type, 'image')
  assert.equal(waiting[0]!.jobWaiting, true)
  finish(value, 'm00')
  assert.deepEqual(queue(value).map(row => row.chat_id), ['c01', 'c02'], 'one goes, the next chat comes in')
  for (let turn = 0; turn < 40 && queue(value).length; turn++) for (const id of queue(value).map(row => row.id)) finish(value, id)
  assert.equal(count(value, 'SELECT COUNT(*) AS n FROM forward_jobs'), 0, 'every chat had its copy')
  assert.equal(count(value, 'SELECT COUNT(*) AS n FROM forward_job_parts'), 0, 'the kept original goes with the job')
})

test('250 MB counts a job\'s original once: a 9 MB file into thirty chats is kept (it was 270 MB counted)', () => {
  const value = db(), bytes = new Uint8Array(9 * 1024 * 1024).fill(7)
  executeForward(value, me, { kind: 'enqueue-forward-media', request: { id: 'op2', source, targets: chats(30) }, media: file(bytes) })
  assert.equal(count(value, 'SELECT COUNT(*) AS n FROM forward_jobs'), 1)
  assert.equal(count(value, 'SELECT COALESCE(SUM(length(source)),0) AS n FROM forward_job_parts'), bytes.length)
})

test('chats the server shared the photo with go at once with nothing to upload; the others wait to upload two at a time', () => {
  const value = db(), bytes = png(2)
  const targets = chats(10), urls = [`gs://${storageBucket}/chat_media/src/orig.png`]
  executeForward(value, me, { kind: 'enqueue-forward-media', request: { id: 'op3', source, targets }, media: photo(bytes, { urls, targets: targets.slice(0, 5).map(target => target.chatId), name: 'a.png' }) })
  assert.deepEqual(queue(value).map(row => [row.chat_id, row.state]), [['c00', 'queued'], ['c01', 'queued'], ['c02', 'queued'], ['c03', 'queued'], ['c04', 'queued'], ['c05', 'uploading'], ['c06', 'uploading']])
  assert.equal(count(value, 'SELECT COUNT(*) AS n FROM upload_parts'), 2)
})

test('a text and a photo into three chats go as one job, chat by chat in order; «취소» on the last copy ends the job and its kept bytes', () => {
  const value = db(), bytes = png(3)
  const targets = ['c0', 'c1', 'c2'].map(chatId => ({ chatId, messageIds: [`${chatId}t`, `${chatId}p`] }))
  executeForwardBatch(value, me, { kind: 'enqueue-forward-batch', request: { id: 'op4', sources: [source, { chatId: 'src', messageId: 'orig2', version: '1:2' }], targets },
    content: [{ kind: 'text', text: '안녕', isSilent: false }, { kind: 'media', media: photo(bytes) }] })
  assert.deepEqual(queue(value).map(row => [row.id, row.state]), [['c0t', 'queued'], ['c0p', 'uploading'], ['c1t', 'queued'], ['c1p', 'uploading'], ['c2t', 'queued']])
  assert.deepEqual(forwardJobWaiting(value, me, 'c2').map(row => row.id), ['c2p'])
  assert.equal(dropForwardJobCopy(value, 'c2', 'c2p'), true)
  assert.equal(count(value, 'SELECT COUNT(*) AS n FROM forward_jobs'), 0)
  assert.equal(count(value, 'SELECT COUNT(*) AS n FROM forward_job_parts'), 0)
})

test('pressed again, the same media forward is known and nothing is doubled', () => {
  const value = db()
  const command = { kind: 'enqueue-forward-media' as const, request: { id: 'op5', source, targets: chats(5) }, media: photo(png(4)) }
  executeForward(value, me, command)
  executeForward(value, me, { ...command, media: photo(png(4)) })
  assert.equal(executeForward(value, me, { kind: 'forward-known', request: command.request }), true)
  assert.equal(queue(value).length, 2)
  assert.equal(count(value, 'SELECT COUNT(*) AS n FROM forward_job_parts'), 1)
})
