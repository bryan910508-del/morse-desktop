import assert from 'node:assert/strict'
import { test } from 'node:test'
import { HistoryReader } from '../../src/main/accounts/history-reader'
import type { FirestoreReader, WatchEvents } from '../../src/main/network/firestore-rpc'
import { documents, type FirestoreDocument, type ReadDialog } from '../../src/main/network/firestore-values'

// Isolated run b5d (reports/desktop/2026-11-12-android-findings-crosscheck.md §4-3, review 23:3x): a room left from a jump's
// window (the first unread's, a search result's) — not reaching the newest — kept an EMPTY page with the old tail's resume
// token: jump stops the tail and empties `top` (history-reader.ts jump, `this.top = []`), and keep() kept `top` as it was.
// Opened again, the room showed a ready page of 0 rows («아직 메시지가 없습니다.») until the listen answered, and that
// listen resumed from a token whose documents were not kept, so its first page held only what changed since.
const chatId = 'chat1', me = 'me', peer = 'peer', base = 1_750_000_000
const doc = (index: number): FirestoreDocument => ({
  name: `${documents}/chats/${chatId}/messages/m${String(index).padStart(3, '0')}`, updateTime: { seconds: '1', nanos: 0 },
  fields: { createdAt: { timestampValue: { seconds: String(base + index), nanos: 0 } }, senderId: { stringValue: peer }, text: { stringValue: 'x' }, type: { stringValue: 'text' }, status: { stringValue: 'sent' } }
} as unknown as FirestoreDocument)
const dialog = { summary: { id: chatId, version: '1:0', kind: 'direct', title: 'peer', participantUids: [me, peer], preview: '', unreadCount: 0, markedUnread: false,
  readPositions: {}, readSync: { status: 'ready' }, pinned: false, pinVersion: '', muted: false, archived: false, top: null },
cutoff: null, participantNames: { [me]: 'me', [peer]: 'peer' }, accountUid: me } as unknown as ReadDialog
const tick = () => new Promise(resolve => setTimeout(resolve, 0))
const all = Array.from({ length: 100 }, (_, i) => doc(i + 1))

function opened() {
  const reader = {
    watch: (_t: unknown, _s: AbortSignal, events: WatchEvents) => { queueMicrotask(() => { events.resumeToken?.('t1' as never); events.snapshot(new Map(all.slice(19).map(row => [row.name, row]))); events.state('ready') }); return () => {} },
    // The read around m010: up to 41 at or before it (newest first), up to 41 after it.
    query: async (_parent: string, structured: { startAt?: { before: boolean } }) => structured.startAt?.before ? all.slice(0, 10).reverse() : all.slice(10, 51)
  } as unknown as FirestoreReader
  let revision = 0
  const history = new HistoryReader(dialog, reader, () => {}, () => ++revision)
  history.start()
  return history
}

test('the tail is kept as it was when the room is left from it', async () => {
  const history = opened(); await tick()
  const kept = history.keep()
  assert.ok(kept); assert.equal(kept!.documents.length, 81)
})

test('left from a jump\'s window that does not reach the newest, nothing is kept (no empty page, no stale token)', async () => {
  const history = opened(); await tick()
  const shown = await history.jump({ seconds: base + 10, nanoseconds: 0, id: 'm010' })
  assert.equal(shown.focusMessageId, 'm010'); assert.equal(shown.newerAvailable, true)
  assert.equal(history.keep(), null)
})
