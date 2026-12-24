import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'

// Review 12-22 23:5x ③ (#551): «보내기 취소» read the row (queued), decided «drop it here», and wrote that apart — and a
// claim and its send could come in between (the drain takes queued rows as they are due): the row was then dropped as
// never sent while its send was on its way, so the server kept a copy no revoke went after. The decision is now made in
// the worker in one step with the row as it is then (cancelIntent): one claimed — 'uncertain', out or going out — is
// revoked; one not yet claimed is dropped, and its claim then finds nothing. The drain looks again after its claim.
const worker = readFileSync('src/main/storage/delivery-worker.ts', 'utf8')
function tables(): Database.Database {
  const db = new Database(':memory:')
  for (const name of ['intents', 'upload_parts']) db.exec(worker.match(new RegExp(`CREATE TABLE IF NOT EXISTS ${name} \\([^;]*;`))![0])
  // The columns the worker adds after (delivery-worker.ts: upload, source, …).
  for (const [name, type] of [['upload', 'TEXT'], ['source', 'BLOB'], ['source_digest', 'TEXT'], ['upload_request_digest', 'TEXT'], ['forward_operation_id', 'TEXT']]) db.exec(`ALTER TABLE intents ADD COLUMN ${name} ${type}`)
  // #553: a cancel that drops a row forgets its sent time (sent-times.ts), as the worker's table has it.
  db.exec('CREATE TABLE IF NOT EXISTS sent_times (intent_id TEXT PRIMARY KEY, at REAL NOT NULL);')
  db.prepare("INSERT INTO intents(id,chat_id,wire,digest,created_at,state) VALUES('m1','c1','{}','d',1,'queued')").run()
  return db
}
const claim = (db: Database.Database): boolean => db.prepare("UPDATE intents SET state='uncertain',reason='ack-pending' WHERE id=? AND state='queued' AND wire IS NOT NULL").run('m1').changes === 1
const state = (db: Database.Database): string => (db.prepare('SELECT state FROM intents WHERE id=?').get('m1') as { state: string }).state

test('a cancel decided after the drain\'s claim revokes; one before it drops the row and the claim finds nothing', async () => {
  const { cancelIntent } = await import('../../src/main/storage/intent-cancel')
  const after = tables()
  assert.equal(claim(after), true)
  assert.equal(cancelIntent(after, 'm1'), 'revoke'); assert.equal(state(after), 'revoking')
  const before = tables()
  assert.equal(cancelIntent(before, 'm1'), 'discard'); assert.equal(state(before), 'discarded')
  assert.equal(claim(before), false, 'nothing is sent after it')
  assert.equal(cancelIntent(before, 'm1'), 'none', 'a second press finds nothing')
})

test('the outbox asks the worker to decide, and the drain does not send what was cancelled meanwhile', () => {
  const outbox = readFileSync('src/main/messaging/outbox.ts', 'utf8')
  assert.match(outbox, /await this\.store\(\{ kind: 'cancel', id \}, validate\)/)
  assert.doesNotMatch(outbox, /plan\.revoke \? \{ kind: 'revoke', id \}/)
  // #553: the drain's own cancel says the claimed row was not emitted (b553-cancel-unemitted-sent-time).
  // #427 (2-04 merge): this runs in the send's own step, which returns rather than going on with the loop.
  assert.match(outbox, /if \(!await this\.store<boolean>\(\{ kind: 'claim', id: intent\.id \}\)\) return true\n(?:\s+\/\/[^\n]*\n)+\s+if \(this\.cancelled\.has\(intent\.id\)\) \{ this\.unsent\(at\); await this\.store\(\{ kind: 'cancel', id: intent\.id, unemitted: true \}\); return true \}/)
  assert.match(worker, /case 'cancel': return cancelIntent\(db, identifier\(command\.id\), command\.unemitted === true\)/)
})

// Review 12-22 23:5x ④: the revokes ran inside the drain, before its sends and one after another — one slow (a read or a
// write up to 35 s each, four of them) held every room's sends — and only a write the server refused three times ended
// one: a read refused (a new 1:1's first message, whose room the server never made) was tried again for ever. They now go
// beside the queue as uploads do, and a refusal of the read ends one after three tries as a refused write does.
test('a revoke ends after three refusals of its read or its write; a lost connection never ends it', async () => {
  const { revokeGivesUp } = await import('../../src/main/messaging/outbox')
  const { ReadFailure } = await import('../../src/main/network/firestore-values')
  const { MessageMutationFailure } = await import('../../src/main/network/contracts')
  assert.equal(revokeGivesUp(new ReadFailure('permission'), 3), true)
  assert.equal(revokeGivesUp(new ReadFailure('permission'), 2), false)
  assert.equal(revokeGivesUp(new ReadFailure('data'), 3), true)
  assert.equal(revokeGivesUp(new ReadFailure('network'), 50), false)
  assert.equal(revokeGivesUp(new MessageMutationFailure('refused', true), 3), true); assert.equal(revokeGivesUp(new MessageMutationFailure('lost', false), 50), false)
  assert.equal(revokeGivesUp(new Error('offline'), 50), false)
})

test('the drain starts the revokes beside it and goes on to its sends', () => {
  const outbox = readFileSync('src/main/messaging/outbox.ts', 'utf8')
  // #427 (2-04 merge): the loop keeps several rooms' sends on their way (flying) — the revokes still start before each look.
  const drain = outbox.slice(outbox.indexOf('      while (this.active(signal) && !failed) {\n'))
  assert.match(drain, /^ {6}while \(this\.active\(signal\) && !failed\) \{\n[\s\S]*?\n\s+this\.startRevokes\(signal\)\n(?:(?!revokeCancelledSend)[\s\S])*?\n\s+const rows = await this\.store<StoredIntent\[\]>\(\{ kind: 'list' \}\)/)
  assert.doesNotMatch(drain.slice(0, drain.indexOf("kind: 'list' }")), /revokeCancelledSend/)
  assert.match(outbox, /await Promise\.all\(\[\.\.\.this\.uploads\.values\(\)\]\.map\(upload => upload\.task\?\.catch\(\(\) => \{\}\)\)\); await this\.revokeTask\?\.catch\(\(\) => \{\}\)/)
})
