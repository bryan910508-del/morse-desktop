import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { CloudDrafts, type CloudDraftSource } from '../../src/main/accounts/cloud-drafts'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'

// Review 12-03 16:2x (reports/android/2026-12-03-0315-rehearsal6-security.md P3, decided (가)): «모든 초안 지우기» marked
// its time with this device's clock, and a copy no later than it went blank. A clock running ahead then blanked drafts
// another device wrote after the clear — lost without a word. Now the mark is the newest server write time (updateTime)
// of the copies this device has seen when it clears; a clear before the first listing takes that listing's newest. A
// copy is compared by its server write time, never a client's clock.
const wire = (ms: number) => ({ seconds: String(Math.floor(ms / 1000)), nanos: (ms % 1000) * 1_000_000 })
// updatedAt is what the writing device said; updateTime is the server's.
const doc = (chatId: string, text: string, serverMs: number, clientMs = serverMs): FirestoreDocument => ({ name: `${documents}/users/me/composerDrafts/${chatId}`,
  fields: { text: { stringValue: text }, updatedAt: { timestampValue: wire(clientMs) } }, updateTime: wire(serverMs) } as unknown as FirestoreDocument)
function drafts(now: number) {
  const writes: [string, string][] = [], adopted: string[] = [], marks: number[] = []
  let snapshot: ((rows: Iterable<FirestoreDocument>) => void) | null = null, cleared: number | null = null
  const source: CloudDraftSource = { watch: (_t, take) => { snapshot = take; return () => {} }, write: async (chatId, text) => { writes.push([chatId, text]); return 1n as never }, close: () => {} }
  const cloud = new CloudDrafts('me', () => source, () => {}, {
    state: async () => ({ text: '', synced: null, editedAt: null }), adopt: async (chatId: string) => { adopted.push(chatId) }, markSynced: async () => {}, unsynced: async () => [],
    open: () => false, show: () => {}, eligible: () => true, clearedAt: async () => cleared, markCleared: async (at: number) => { marks.push(at); cleared = at }
  } as never, () => now, 1000)
  cloud.resume()
  const clear = async (): Promise<number | null> => {
    let given: number | null | undefined
    await cloud.clearAll(async mark => { given = mark; cleared = mark ?? now; return { chats: [], clearedAt: cleared } })
    return given ?? null
  }
  return { cloud, writes, adopted, marks, clear, rows: (rows: FirestoreDocument[]) => snapshot!(rows) }
}
const settle = () => new Promise(resolve => setTimeout(resolve, 20))

test('K-1 the clear\'s mark is the newest copy seen, not this device\'s clock; a later copy from elsewhere is taken', async () => {
  const d = drafts(9_000_000) // this device's clock runs far ahead
  d.rows([doc('a', 'old', 3_000_000)])
  await settle()
  assert.equal(await d.clear(), 3_000_000)
  d.rows([doc('a', 'old', 3_000_000), doc('b', 'written elsewhere after the clear', 4_000_000)])
  await settle()
  assert.ok(d.adopted.includes('b'), 'not blanked by the clock')
  assert.ok(!d.writes.some(([chatId, text]) => chatId === 'b' && text === ''))
})

test('K-2 a clear before the first listing takes that listing\'s newest, kept in the store', async () => {
  const d = drafts(9_000_000)
  assert.equal(await d.clear(), null, 'nothing seen yet')
  d.rows([doc('old', 'from before', 3_000_000)])
  await settle()
  assert.deepEqual(d.marks, [3_000_000])
  assert.ok(d.writes.some(([chatId, text]) => chatId === 'old' && text === ''), 'what was there goes blank')
  d.rows([doc('old', 'from before', 3_000_000), doc('new', 'after', 3_500_000)])
  await settle()
  assert.ok(d.adopted.includes('new'))
})

test('K-3 compared by the server\'s time: a copy whose writer\'s clock lags is still newer when the server says so', async () => {
  const d = drafts(9_000_000)
  d.rows([doc('a', 'old', 3_000_000)])
  await settle(); await d.clear()
  d.rows([doc('a', 'old', 3_000_000), doc('c', 'phone clock behind', 4_000_000, 1_000_000)])
  await settle()
  assert.ok(d.adopted.includes('c'))
})

test('K-4 wired: the session hands the mark to the store; the store keeps a mark set later', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /await this\.cloudDrafts\.clearAll\(mark => this\.delivery\.clearDrafts\(mark\)\)/)
  assert.match(session, /markCleared: at => this\.delivery\.markDraftsCleared\(at\)/)
  const worker = readFileSync('src/main/storage/delivery-worker.ts', 'utf8')
  assert.match(worker, /const clearedAt = typeof command\.mark === 'number' && Number\.isFinite\(command\.mark\) \? command\.mark : Date\.now\(\)/)
  assert.match(worker, /case 'drafts-clear-mark':/)
})
