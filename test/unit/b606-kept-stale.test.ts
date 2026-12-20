import assert from 'node:assert/strict'
import { mock, test } from 'node:test'
import { HistoryReader } from '../../src/main/accounts/history-reader'
import type { KeptHistory } from '../../src/main/accounts/kept-histories'
import type { FirestoreReader, WatchEvents, WatchResumeToken } from '../../src/main/network/firestore-rpc'
import { documents, ReadFailure, type FirestoreDocument, type ReadDialog } from '../../src/main/network/firestore-values'
import type { HistorySnapshot } from '../../src/shared/model'
import { unreadEntry } from '../../src/shared/unread-entry'

// B606 (reports/desktop/2026-11-12-1217-self-review.md #1, review 20:3x): a chat this run had open keeps its last page
// (B87). Reopened after new messages came while it was closed, that page drew at once and the unread decision was made
// on it — every row read, so «the bottom» with no divider — before the resumed listen brought the new ones. Now a kept
// page older than the room's newest message (summary.top) is held: the window gets the first current snapshot and
// decides on it, as it waits for the page around the first unread (B598: the tail is not drawn first). A kept page as
// new as the room still shows at once. Should the listen not come (an error, or 15 s), the kept page shows as before.
const chatId = 'chat1', me = 'me', peer = 'peer', base = 1_750_000_000
const doc = (index: number): FirestoreDocument => ({
  name: `${documents}/chats/${chatId}/messages/m${index}`, updateTime: { seconds: '1', nanos: 0 },
  fields: { createdAt: { timestampValue: { seconds: String(base + index), nanos: 0 } }, senderId: { stringValue: peer }, text: { stringValue: `m${index}` }, type: { stringValue: 'text' }, status: { stringValue: 'sent' } }
} as unknown as FirestoreDocument)
const dialog = (top: number) => ({
  summary: { id: chatId, version: '1:0', kind: 'direct', title: 'peer', participantUids: [me, peer], preview: '', unreadCount: 0, markedUnread: false,
    readPositions: {}, readSync: { status: 'ready' }, pinned: false, pinVersion: '', muted: false, archived: false,
    // As the room's document decodes (firestore-values.ts): the position carries the chat's id, the message's is beside it.
    top: { seconds: base + top, nanoseconds: 0, id: chatId }, topMessageId: `m${top}` },
  cutoff: null, participantNames: { [me]: 'me', [peer]: 'peer' }, accountUid: me
} as unknown as ReadDialog)
const tick = () => new Promise(resolve => setTimeout(resolve, 0))
const rows = (...indexes: number[]) => new Map(indexes.map(index => [doc(index).name, doc(index)]))

function opened(top: number, keptRows: number[]) {
  const watches: WatchEvents[] = [], published: HistorySnapshot[] = []
  const reader = { watch: (_t: unknown, _s: AbortSignal, events: WatchEvents) => { watches.push(events); return () => {} }, query: async () => [] } as unknown as FirestoreReader
  let revision = 0
  const kept = (query: string): KeptHistory => ({ query, documents: keptRows.map(doc).reverse(), token: 'token' as unknown as WatchResumeToken })
  const history = new HistoryReader(dialog(top), reader, snapshot => { published.push(snapshot) }, () => ++revision, () => false, () => true, () => [], kept)
  history.start()
  return { history, published, events: () => watches[0]! }
}

// #294 (가) (review 14:31 ⑴): the stale page is drawn at once, marked keptStale; the window decides only on the first current
// snapshot (b0107-kept-stale-drawn.test.ts), so the divider still stands above the first new message.
test('a kept page older than the room is drawn marked stale: the first current snapshot decides, and the divider stands above the first new message', async () => {
  // Read up to m3 when it closed; m4 and m5 came while it was closed (the room's top is m5).
  const room = opened(5, [1, 2, 3])
  assert.equal(room.history.snapshot.keptStale, true, 'the stale kept page is drawn, marked')
  assert.ok(room.published.every(snapshot => snapshot.status !== 'ready' || snapshot.keptStale === true), 'nothing the window may decide on reaches it')
  room.events().snapshot(rows(1, 2, 3, 4, 5)); room.events().state('ready'); await tick()
  const shown = room.history.snapshot
  assert.equal(shown.status, 'ready'); assert.deepEqual(shown.messages.map(message => message.id), ['m1', 'm2', 'm3', 'm4', 'm5'])
  const cursor = { at: (base + 3) * 1000, id: 'm3' }
  assert.deepEqual(unreadEntry(shown, 2, cursor, me), { kind: 'message', id: 'm4' })
})

test('the kept page alone would open at the bottom (why it is held)', () => {
  const room = opened(3, [1, 2, 3])
  assert.deepEqual(unreadEntry(room.history.snapshot, 2, { at: (base + 3) * 1000, id: 'm3' }, me), { kind: 'bottom' })
})

test('a kept page as new as the room shows at once (B87)', () => {
  const room = opened(3, [1, 2, 3])
  assert.equal(room.history.snapshot.status, 'ready')
  assert.deepEqual(room.history.snapshot.messages.map(message => message.id), ['m1', 'm2', 'm3'])
  assert.equal(room.published.filter(snapshot => snapshot.status === 'ready').length, 1)
})

test('no live page coming — an error, or 15 s — shows the kept page as before', async () => {
  const failing = opened(5, [1, 2, 3])
  failing.events().reconnecting!(new ReadFailure('network')); await tick()
  assert.equal(failing.history.snapshot.status, 'ready', 'the network is away: what there is shows')
  assert.deepEqual(failing.history.snapshot.messages.map(message => message.id), ['m1', 'm2', 'm3'])
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const slow = opened(5, [1, 2, 3])
    slow.events().reconnecting!()
    assert.equal(slow.history.snapshot.keptStale, true, 'a listen only starting still leaves it stale')
    mock.timers.tick(14_999); assert.equal(slow.history.snapshot.keptStale, true)
    mock.timers.tick(1); assert.equal(slow.history.snapshot.keptStale, undefined); assert.equal(slow.history.snapshot.status, 'ready')
    // A snapshot after that replaces it as any snapshot does.
    slow.events().snapshot(rows(1, 2, 3, 4, 5)); slow.events().state('ready')
    assert.equal(slow.history.snapshot.messages.length, 5)
  } finally { mock.timers.reset() }
})
