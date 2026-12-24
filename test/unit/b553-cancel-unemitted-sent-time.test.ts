import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'

// Backlog #553 (rejoin review 12-23 W3, #551 × #442): the drain claims a row (its sent time is kept, #442 D3) and then finds it
// cancelled meanwhile — it never emits it. The cancel took the claimed row as «out or going out»: it was kept for a revoke
// and its sent time stayed, one of the eighty a minute held for a message that never went, past a restart too. Only the
// live drain knows it did not emit it, so it says so; such a row is dropped here, with its sent time.
const worker = readFileSync('src/main/storage/delivery-worker.ts', 'utf8')
function tables(): Database.Database {
  const db = new Database(':memory:')
  for (const name of ['intents', 'upload_parts']) db.exec(worker.match(new RegExp(`CREATE TABLE IF NOT EXISTS ${name} \\([^;]*;`))![0])
  for (const [name, type] of [['upload', 'TEXT'], ['source', 'BLOB'], ['source_digest', 'TEXT'], ['upload_request_digest', 'TEXT'], ['forward_operation_id', 'TEXT']]) db.exec(`ALTER TABLE intents ADD COLUMN ${name} ${type}`)
  db.exec(worker.match(/CREATE TABLE IF NOT EXISTS sent_times \([^;]*;/)?.[0] ?? "CREATE TABLE IF NOT EXISTS sent_times (intent_id TEXT PRIMARY KEY, at REAL NOT NULL);")
  db.prepare("INSERT INTO intents(id,chat_id,wire,digest,created_at,state) VALUES('m1','c1','{}','d',1,'queued')").run()
  return db
}
const state = (db: Database.Database): string => (db.prepare('SELECT state FROM intents WHERE id=?').get('m1') as { state: string }).state
const times = (db: Database.Database): number => (db.prepare('SELECT COUNT(*) AS n FROM sent_times').get() as { n: number }).n

test('#553 a row claimed but not emitted when its cancel comes is dropped with its sent time; one emitted is still revoked', async () => {
  const { cancelIntent } = await import('../../src/main/storage/intent-cancel'), { markSent } = await import('../../src/main/storage/sent-times')
  const claim = (db: Database.Database): void => { db.prepare("UPDATE intents SET state='uncertain',reason='ack-pending' WHERE id='m1'").run(); markSent(db, 'm1', Date.now()) }
  const unemitted = tables(); claim(unemitted)
  assert.equal(cancelIntent(unemitted, 'm1', true), 'discard'); assert.equal(state(unemitted), 'discarded'); assert.equal(times(unemitted), 0)
  const out = tables(); claim(out)
  assert.equal(cancelIntent(out, 'm1'), 'revoke'); assert.equal(state(out), 'revoking'); assert.equal(times(out), 1, 'it may be on the server: its time stays')
  const queued = tables()
  assert.equal(cancelIntent(queued, 'm1', true), 'discard', 'not claimed: dropped as before')
})

test('#553 the drain says the row was not emitted, through the worker\'s one cancel', () => {
  const outbox = readFileSync('src/main/messaging/outbox.ts', 'utf8'), protocol = readFileSync('src/main/storage/delivery-protocol.ts', 'utf8')
  // #427 (2-04 merge): the send's step returns instead of the loop going on, and gives back the time it had counted.
  assert.match(outbox, /if \(this\.cancelled\.has\(intent\.id\)\) \{ this\.unsent\(at\); await this\.store\(\{ kind: 'cancel', id: intent\.id, unemitted: true \}\); return true \}/)
  assert.match(protocol, /\| \{ kind: 'cancel'; id: string; unemitted\?: true \}/)
  assert.match(worker, /case 'cancel': return cancelIntent\(db, identifier\(command\.id\), command\.unemitted === true\)/)
})
