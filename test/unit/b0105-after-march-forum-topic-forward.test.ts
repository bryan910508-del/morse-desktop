// Carried from the line after March (tests of 1bea186c8).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import { executeForward } from '../../src/main/storage/forward-table'
import { executeForwardTexts } from '../../src/main/storage/forward-text-batch-table'
import { forwardJobPartsTable, forwardJobsTable } from '../../src/main/storage/forward-job-protocol'

// Decide-86b (review 12-16 13:5x «함 (S · 새 글 0)»): the decided S lines, after decide-86's first seven.

// F4 (gaps-78 F4): a copy forwarded into a forum group carried no categoryId, so it always landed in the general topic. iOS
// sends it to the topic chosen in that group (MorseForwardPreparationCoordinator.swift:577-582 destinationCategory: the chosen
// topic if it still exists, else the general one). Now the outbox names each forum target's topic beside the request (not in
// it — a retry of the same forward stays the same request), the forward tables keep it on the job's target, and every copy
// made for that chat carries it.

test('D86b-F4 a forward into a forum group goes to the topic chosen there', () => {
  const protocol = readFileSync('src/main/storage/forward-job-protocol.ts', 'utf8')
  assert.match(protocol, /export interface ForwardJobTarget \{ chatId: string; messageIds: string\[\]; peerUid\?: string\n\s+\/\/ Decide-86b F4[^\n]*\n\s+categoryId\?: string/)
  const job = readFileSync('src/main/storage/forward-job-table.ts', 'utf8')
  assert.match(job, /export function jobTopic\(topics: Readonly<Record<string, string>> \| undefined, chatId: string\): \{ categoryId\?: string \}/)
  assert.equal((job.match(/\.\.\.topicOf\(target\)/g) ?? []).length, 3)
  for (const [file, count] of [['src/main/storage/forward-table.ts', 2], ['src/main/storage/forward-text-batch-table.ts', 1], ['src/main/storage/forward-batch-table.ts', 1]] as const) {
    const source = readFileSync(file, 'utf8')
    assert.equal((source.match(/\.\.\.jobTopic\(command\.topics, target\.chatId\)/g) ?? []).length, count, file)
  }
  const outbox = readFileSync('src/main/messaging/outbox.ts', 'utf8')
  assert.match(outbox, /private forumTopics\(chatIds: readonly string\[\]\): Record<string, string> \| undefined \{/)
  for (const kind of ['enqueue-forward', 'enqueue-forward-texts', 'enqueue-forward-media', 'enqueue-forward-batch'])
    assert.match(outbox, new RegExp(`kind: '${kind}', request, [^\\n]*\\.\\.\\.this\\.topicsOf\\(request\\)`), kind)
})

const source = { chatId: 'src1', messageId: 'm1', version: '1700000000:0' }
function sent(run: (value: Database.Database) => void): { chat: string; topic: unknown }[] {
  const value = new Database(':memory:')
  value.exec(`CREATE TABLE forward_receipts (operation_id TEXT PRIMARY KEY, request_digest TEXT NOT NULL, content_digest TEXT NOT NULL);
    CREATE TABLE intents (sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, chat_id TEXT NOT NULL, wire TEXT, digest TEXT NOT NULL, created_at REAL NOT NULL,
      state TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', upload TEXT, source BLOB, source_digest TEXT, upload_request_digest TEXT, forward_operation_id TEXT);
    CREATE TABLE upload_parts (intent_id TEXT NOT NULL, part_index INTEGER NOT NULL, descriptor TEXT NOT NULL, source BLOB NOT NULL, url TEXT, PRIMARY KEY(intent_id,part_index));`)
  value.exec(forwardJobsTable); value.exec(forwardJobPartsTable); run(value)
  return (value.prepare('SELECT chat_id AS chat, wire FROM intents ORDER BY sequence').all() as { chat: string; wire: string }[]).map(row => ({ chat: row.chat, topic: JSON.parse(row.wire).categoryId }))
}
test('the stored copies: the forum group\'s carries its topic, the other room\'s none; asked again it is the same request', () => {
  const one = { kind: 'enqueue-forward', text: '글', isSilent: false, topics: { forum: 'topic2' }, request: { id: 'op1', source, targets: [{ chatId: 'forum', messageId: 'n1' }, { chatId: 'room', messageId: 'n2' }] } }
  assert.deepEqual(sent(value => { executeForward(value, 'me', one as never); executeForward(value, 'me', { ...one, topics: { forum: 'topic3' } } as never) }), [{ chat: 'forum', topic: 'topic2' }, { chat: 'room', topic: undefined }])
  const texts = { kind: 'enqueue-forward-texts', content: [{ text: '하나', isSilent: false }, { text: '둘', isSilent: false }], topics: { forum: 'topic2' },
    request: { id: 'op2', sources: [source, { ...source, messageId: 'm2' }], targets: [{ chatId: 'forum', messageIds: ['n1', 'n2'] }] } }
  assert.deepEqual(sent(value => { executeForwardTexts(value, 'me', texts as never) }), [{ chat: 'forum', topic: 'topic2' }, { chat: 'forum', topic: 'topic2' }])
})
