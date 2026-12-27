import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { CloudDrafts, type CloudDraftSource } from '../../src/main/accounts/cloud-drafts'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'

// Review 12-04 09:1x ⓑ (security pass of rehearsal 0315 -7 … -12 P3 ×2, decided (나)): a «모든 초안 지우기» made before
// the first listing took that listing's newest copy as its mark — so a draft another device wrote in the seconds between
// the press and the listing went blank too. Telegram clears on the server at the server's time (messages.clearAllDrafts);
// here the mark is the earliest server commit time of the clear's own blank writes, the listing's newest only when none
// of them went. And a restart before the mark was found no longer leaves this device's clock as the mark: the store keeps
// «not found yet», and the first listing after the restart gives it.
const wire = (ms: number) => ({ seconds: String(Math.floor(ms / 1000)), nanos: (ms % 1000) * 1_000_000 })
const doc = (chatId: string, text: string, serverMs: number): FirestoreDocument => ({ name: `${documents}/users/me/composerDrafts/${chatId}`,
  fields: { text: { stringValue: text }, updatedAt: { timestampValue: wire(serverMs) } }, updateTime: wire(serverMs) } as unknown as FirestoreDocument)
function drafts(options: { commitMs?: number; gate?: Promise<void>; fail?: boolean; stored?: number | null; pending?: boolean } = {}) {
  const writes: [string, string][] = [], adopted: string[] = [], marks: number[] = []
  let snapshot: ((rows: Iterable<FirestoreDocument>) => void) | null = null, cleared: number | null = options.stored ?? null, pending = options.pending ?? false
  const source: CloudDraftSource = { watch: (_t, take) => { snapshot = take; return () => {} }, close: () => {},
    write: async (chatId, text) => {
      writes.push([chatId, text]); await options.gate
      if (options.fail) throw new Error('offline')
      return BigInt(options.commitMs ?? 1) * 1_000_000n
    } }
  const cloud = new CloudDrafts('me', () => source, () => {}, {
    state: async () => ({ text: '', synced: null, editedAt: null }), adopt: async (chatId: string) => { adopted.push(chatId) }, markSynced: async () => {}, unsynced: async () => [],
    open: () => false, show: () => {}, eligible: () => true, clearedAt: async () => cleared, clearPending: async () => pending,
    markCleared: async (at: number) => { marks.push(at); cleared = at; pending = false }
  } as never, () => 9_000_000, 1000)
  cloud.resume()
  const clear = () => cloud.clearAll(async mark => { cleared = mark ?? 9_000_000; pending = mark === null; return { chats: ['mine'], clearedAt: cleared } })
  return { cloud, writes, adopted, marks, clear, rows: (rows: FirestoreDocument[]) => snapshot!(rows) }
}
const settle = () => new Promise(resolve => setTimeout(resolve, 20))

test('DM-1 a clear before the first listing is marked by its own blank write\'s server time — a copy written after it stays', async () => {
  const d = drafts({ commitMs: 3_500_000 })
  await d.clear()
  assert.deepEqual(d.marks, [3_500_000])
  d.rows([doc('before', 'from before the clear', 3_000_000), doc('after', 'written elsewhere after the clear', 3_600_000)])
  await settle()
  assert.ok(d.writes.some(([chatId, text]) => chatId === 'before' && text === ''), 'what was there goes blank')
  assert.ok(d.adopted.includes('after'), 'what came after stays')
  assert.ok(!d.writes.some(([chatId, text]) => chatId === 'after' && text === ''))
})

test('DM-2 the first listing answering while the clear\'s write is still out waits for that write\'s time', async () => {
  let open!: () => void
  const d = drafts({ commitMs: 3_500_000, gate: new Promise<void>(resolve => { open = resolve }) })
  const clearing = d.clear()
  await settle()
  d.rows([doc('before', 'from before the clear', 3_000_000), doc('after', 'written elsewhere after the clear', 3_600_000)])
  await settle()
  open(); await clearing; await settle()
  assert.deepEqual(d.marks, [3_500_000])
  assert.ok(d.adopted.includes('after'))
  assert.ok(d.writes.some(([chatId, text]) => chatId === 'before' && text === ''))
})

test('DM-3 none of the clear\'s writes went: the first listing\'s newest is the mark, as before', async () => {
  const d = drafts({ fail: true })
  await d.clear()
  d.rows([doc('old', 'from before', 3_000_000)])
  await settle()
  assert.deepEqual(d.marks, [3_000_000])
})

test('DM-4 after a restart with the mark not found yet, the first listing gives it — not this device\'s clock', async () => {
  // This device's clock ran behind when it cleared: kept as 1_000_000 with «not found yet».
  const d = drafts({ stored: 1_000_000, pending: true })
  d.rows([doc('old', 'from before the clear', 3_000_000)])
  await settle()
  assert.deepEqual(d.marks, [3_000_000])
  assert.ok(d.writes.some(([chatId, text]) => chatId === 'old' && text === ''), 'the account\'s older copy goes blank')
  assert.ok(!d.adopted.includes('old'))
})

test('DM-5 wired: the store keeps «not found yet» with the clear and lets it go with the mark', () => {
  const worker = readFileSync('src/main/storage/delivery-worker.ts', 'utf8')
  assert.match(worker, /CREATE TABLE IF NOT EXISTS draft_clear \(id INTEGER PRIMARY KEY CHECK \(id = 1\), cleared_at REAL NOT NULL, pending INTEGER NOT NULL DEFAULT 0\)/)
  assert.match(worker, /ALTER TABLE draft_clear ADD COLUMN pending INTEGER NOT NULL DEFAULT 0/)
  assert.match(worker, /case 'drafts-clear-pending':/)
  assert.match(worker, /UPDATE draft_clear SET cleared_at = \?, pending = 0 WHERE id = 1/)
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /clearPending: \(\) => this\.delivery\.draftsClearPending\(\)/)
})
