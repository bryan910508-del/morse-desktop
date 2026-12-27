import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { CloudDrafts, type CloudDraftSource, type LocalDraftState } from '../../src/main/accounts/cloud-drafts'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'

// Rehearsal -3 security pass P2 (reports/desktop/2026-12-03-0315-rehearsal3-security.md; #166 G16): «모든 초안 지우기» did
// not stick — the blank writes that could not go were kept in memory only, and the local rows were deleted, so after a
// restart (or a clear before the first snapshot) every older cloud copy was taken back as this device's draft. Now the
// time of the clear is kept in this device's store; a cloud copy from before it is written blank, not taken. P3: a copy
// whose settling began before the clear is dropped (the clear's generation).
// The gRPC wire's time: {seconds, nanos} (firestore-values.ts timestamp).
const wire = (ms: number) => ({ seconds: String(Math.floor(ms / 1000)), nanos: (ms % 1000) * 1_000_000 })
const doc = (chatId: string, text: string, updatedMs: number): FirestoreDocument => ({ name: `${documents}/users/me/composerDrafts/${chatId}`,
  fields: { text: { stringValue: text }, updatedAt: { timestampValue: wire(updatedMs) } }, updateTime: wire(updatedMs) } as unknown as FirestoreDocument)
function drafts(clearedAt: number | null, state: (chatId: string) => Promise<LocalDraftState> = async () => ({ text: '', synced: null, editedAt: null })) {
  const writes: [string, string][] = [], adopted: string[] = []
  let snapshot: ((rows: Iterable<FirestoreDocument>) => void) | null = null
  const source: CloudDraftSource = { watch: (_t, take) => { snapshot = take; return () => {} }, write: async (chatId, text) => { writes.push([chatId, text]); return 1n as never }, close: () => {} }
  const cloud = new CloudDrafts('me', () => source, () => {}, {
    state, adopt: async chatId => { adopted.push(chatId) }, markSynced: async () => {}, unsynced: async () => [],
    open: () => false, show: () => {}, eligible: () => true, clearedAt: async () => clearedAt
  } as never, () => 5_000_000, 1000)
  cloud.resume()
  return { cloud, writes, adopted, rows: (rows: FirestoreDocument[]) => snapshot!(rows) }
}
const settle = () => new Promise(resolve => setTimeout(resolve, 20))

test('D-1 after a restart, a copy older than the clear goes blank; a newer one is taken', async () => {
  const d = drafts(4_000_000)
  d.rows([doc('old', 'before the clear', 3_000_000), doc('new', 'typed elsewhere after', 4_500_000)])
  await settle()
  assert.deepEqual(d.adopted, ['new'])
  assert.deepEqual(d.writes, [['old', '']])
})

test('D-2 never cleared: as before', async () => {
  const d = drafts(null)
  d.rows([doc('a', 'x', 3_000_000)])
  await settle()
  assert.deepEqual(d.adopted, ['a'])
  assert.deepEqual(d.writes, [])
})

test('D-3 a copy whose settling began before the clear is not taken after it', async () => {
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  const d = drafts(null, async () => { await gate; return { text: '', synced: null, editedAt: null } })
  d.rows([doc('y', 'arrives as the clear starts', 4_900_000)])
  const clearing = d.cloud.clearAll(async () => ({ chats: [], clearedAt: 5_000_000 }))
  release(); await clearing; await settle()
  assert.deepEqual(d.adopted, [])
  assert.ok(d.writes.some(([chatId, text]) => chatId === 'y' && text === ''))
})

test('D-4 wired: the store keeps the time of the clear (and drops it with the account); the session hands the local clear in', () => {
  const worker = readFileSync('src/main/storage/delivery-worker.ts', 'utf8')
  assert.match(worker, /CREATE TABLE IF NOT EXISTS draft_clear \(id INTEGER PRIMARY KEY CHECK \(id = 1\), cleared_at REAL NOT NULL(?:, pending INTEGER NOT NULL DEFAULT 0)?\)/)
  assert.match(worker, /INSERT INTO draft_clear\(id, cleared_at(?:, pending)?\) VALUES\(1, \?(?:, \?)?\) ON CONFLICT\(id\) DO UPDATE SET cleared_at=excluded\.cleared_at/)
  assert.match(worker, /DELETE FROM draft_clear;/)
  assert.match(worker, /case 'drafts-cleared-at':/)
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  // Review 12-03 16:2x: the mark goes with it.
  assert.match(session, /await this\.cloudDrafts\.clearAll\(mark => this\.delivery\.clearDrafts\(mark\)\)/)
  assert.match(session, /clearedAt: \(\) => this\.delivery\.draftsClearedAt\(\),/)
})
