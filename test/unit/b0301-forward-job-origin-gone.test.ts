import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import * as jobTable from '../../src/main/storage/forward-job-table'
import * as outbox from '../../src/main/messaging/outbox'
import { executeForwardTexts } from '../../src/main/storage/forward-text-batch-table'
import { forwardJobsTable } from '../../src/main/storage/forward-job-protocol'
import { documents, ReadFailure, type FirestoreDocument } from '../../src/main/network/firestore-values'
import { deliveryReason } from '../../src/main/messaging/text-identity'
import { setLanguage } from '../../src/shared/i18n'

// Release security pass 12-01 (review 20:3x C ⓔ, 3-01): a forward job (#53 ④–⑤) runs for hours or days with what it kept
// of its originals; an original deleted for everyone, or a post taken down, went on being copied to the chats left. tdesktop
// names the originals in every forwardMessages request and the server fails a gone one (MESSAGE_ID_INVALID). Now a job keeps
// its originals (origin), the outbox reads them again when the job's first copy goes and after every part, and one gone
// stops the job: nothing more is put in, and the copies still waiting fail with «원본 메시지가 삭제되어 전달하지 못했어요».
type Origins = { id: string; next: number; origins: { kind: string; roomId: string; messageId: string }[] }[]
const origins = (jobTable as unknown as { forwardJobOrigins?(db: Database.Database): Origins }).forwardJobOrigins
const stop = (jobTable as unknown as { stopForwardJob?(db: Database.Database, id: string, reason: string): boolean }).stopForwardJob
const gone = (outbox as unknown as { forwardOriginsGone?(origins: Origins[number]['origins'], read: (path: string) => Promise<FirestoreDocument | null>): Promise<boolean> }).forwardOriginsGone
const pathOf = (outbox as unknown as { forwardOriginPath?(origin: Origins[number]['origins'][number]): string }).forwardOriginPath
const me = 'RAk6me'
function db(): Database.Database {
  const value = new Database(':memory:')
  value.exec(`CREATE TABLE forward_receipts (operation_id TEXT PRIMARY KEY, request_digest TEXT NOT NULL, content_digest TEXT NOT NULL);
    CREATE TABLE intents (sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, chat_id TEXT NOT NULL, wire TEXT, digest TEXT NOT NULL, created_at REAL NOT NULL,
      state TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', upload TEXT, source BLOB, source_digest TEXT, upload_request_digest TEXT, forward_operation_id TEXT);`)
  value.exec(forwardJobsTable)
  return value
}
const sources = [{ chatId: 'src1', messageId: 'm1', version: '1700000000:0' }, { chatId: 'src1', messageId: 'm2', version: '1700000001:0' }]
const targets = Array.from({ length: 150 }, (_, i) => ({ chatId: `c${String(i).padStart(3, '0')}`, messageIds: [`a${i}`, `b${i}`] }))
const job = (value: Database.Database): void => { executeForwardTexts(value, me, { kind: 'enqueue-forward-texts', request: { id: 'op1', sources, targets }, content: [{ text: '하나', isSilent: false }, { text: '둘', isSilent: false }] } as never) }

test('E-1 a job keeps its originals and says how far it has fed', () => {
  assert.equal(typeof origins, 'function', 'forwardJobOrigins')
  const value = db(); job(value)
  assert.deepEqual(origins!(value), [{ id: 'op1', next: 80, origins: [{ kind: 'chat', roomId: 'src1', messageId: 'm1' }, { kind: 'chat', roomId: 'src1', messageId: 'm2' }] }])
})

test('E-2 stopped: nothing more is put in, and its copies still waiting fail with the reason', () => {
  assert.equal(typeof stop, 'function', 'stopForwardJob')
  const value = db(); job(value)
  value.prepare("UPDATE intents SET state='sending' WHERE id='a0'").run()
  assert.equal(stop!(value, 'op1', 'FORWARD_SOURCE_GONE'), true)
  assert.equal((value.prepare('SELECT COUNT(*) AS n FROM forward_jobs').get() as { n: number }).n, 0)
  const rows = value.prepare('SELECT id,state,reason FROM intents ORDER BY sequence').all() as { id: string; state: string; reason: string }[]
  assert.equal(rows.length, 80)
  assert.deepEqual(rows[0], { id: 'a0', state: 'sending', reason: '' }, 'one on its way goes its way')
  assert.ok(rows.slice(1).every(row => row.state === 'failed' && row.reason === 'FORWARD_SOURCE_GONE'))
  value.prepare('DELETE FROM intents').run()
  assert.equal(jobTable.feedForwardJobs(value, me), 0)
  assert.equal(stop!(value, 'op1', 'FORWARD_SOURCE_GONE'), false)
})

test('E-3 an original is gone when it is not there, is a tombstone, or is no longer this account\'s; a network failure says nothing', async () => {
  assert.equal(typeof gone, 'function', 'forwardOriginsGone')
  assert.equal(pathOf!({ kind: 'chat', roomId: 'c1', messageId: 'm1' }), `${documents}/chats/c1/messages/m1`)
  assert.equal(pathOf!({ kind: 'inquiry', roomId: 'q1', messageId: 'm1' }), `${documents}/channelInquiries/q1/messages/m1`)
  assert.equal(pathOf!({ kind: 'channel', roomId: 'ch1', messageId: 'p1' }), `${documents}/channels/ch1/posts/p1`)
  const one = [{ kind: 'chat', roomId: 'c1', messageId: 'm1' }]
  const doc = (fields: Record<string, unknown>) => ({ name: 'x', fields } as unknown as FirestoreDocument)
  assert.equal(await gone!(one, async () => doc({ text: { stringValue: '안녕' } })), false)
  assert.equal(await gone!(one, async () => null), true)
  assert.equal(await gone!(one, async () => doc({ isDeleted: { booleanValue: true } })), true)
  assert.equal(await gone!(one, async () => doc({ text: { stringValue: '__deleted__:x' } })), true)
  assert.equal(await gone!(one, async () => { throw new ReadFailure('permission') }), true)
  assert.equal(await gone!(one, async () => { throw new ReadFailure('network') }), false)
})

test('E-4 the outbox looks before a job\'s copy goes or uploads; the copy says why it failed', () => {
  const source = readFileSync('src/main/messaging/outbox.ts', 'utf8')
  assert.match(source, /if \(intent\.forwardOperationId && \(intent\.state === 'queued' \|\| intent\.state === 'uploading'\) && await this\.forwardOriginGone\(intent\.forwardOperationId, signal\)\) continue\n[^\n]*\n\s+if \(rest \|\| failed \|\| Date\.now\(\) < this\.holdUntil\) continue\n\s+if \(intent\.state === 'uploading'\) \{ this\.startUpload/)
  assert.match(source, /if \(looked !== undefined && job\.next < looked \+ forwardJobRoom\) return false/)
  setLanguage('ko')
  assert.equal(deliveryReason('FORWARD_SOURCE_GONE'), '원본 메시지가 삭제되어 전달하지 못했어요.')
})
