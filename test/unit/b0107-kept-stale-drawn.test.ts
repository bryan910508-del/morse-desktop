import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mock, test } from 'node:test'
import { HistoryReader } from '../../src/main/accounts/history-reader'
import type { KeptHistory } from '../../src/main/accounts/kept-histories'
import type { FirestoreReader, WatchEvents, WatchResumeToken } from '../../src/main/network/firestore-rpc'
import { documents, type FirestoreDocument, type ReadDialog } from '../../src/main/network/firestore-values'
import type { HistorySnapshot } from '../../src/shared/model'

// #294 (가) (review 14:31 ⑴, reports/desktop/2026-12-14-swipe-back-and-blank-lists.md): a room that got new messages while
// it was closed — the commonest way a room is opened — held its kept page (B606) and showed an empty window until the
// listen's first snapshot or 15 s. tdesktop draws the History it holds at once (history_widget.cpp:3565-3568 → historyLoaded)
// and decides nothing on what it lacks. Now the kept page is drawn at once, marked stale; only the unread entry (B606 · B598)
// waits for the first current snapshot.
const chatId = 'chat1', me = 'me', peer = 'peer', base = 1_750_000_000
const doc = (index: number): FirestoreDocument => ({
  name: `${documents}/chats/${chatId}/messages/m${index}`, updateTime: { seconds: '1', nanos: 0 },
  fields: { createdAt: { timestampValue: { seconds: String(base + index), nanos: 0 } }, senderId: { stringValue: peer }, text: { stringValue: `m${index}` }, type: { stringValue: 'text' }, status: { stringValue: 'sent' } }
} as unknown as FirestoreDocument)
const dialog = (top: number, id = `m${top}`) => ({
  summary: { id: chatId, version: '1:0', kind: 'direct', title: 'peer', participantUids: [me, peer], preview: '', unreadCount: 0, markedUnread: false,
    readPositions: {}, readSync: { status: 'ready' }, pinned: false, pinVersion: '', muted: false, archived: false,
    // As the room's document decodes (firestore-values.ts): the position carries the chat's id, the message's is beside it.
    top: { seconds: base + top, nanoseconds: 0, id: chatId }, topMessageId: id },
  cutoff: null, participantNames: { [me]: 'me', [peer]: 'peer' }, accountUid: me
} as unknown as ReadDialog)
const rows = (...indexes: number[]) => new Map(indexes.map(index => [doc(index).name, doc(index)]))
function opened(top: number, keptRows: number[], named = (index: number) => doc(index), topId = `m${top}`) {
  const watches: WatchEvents[] = [], published: HistorySnapshot[] = []
  const reader = { watch: (_t: unknown, _s: AbortSignal, events: WatchEvents) => { watches.push(events); return () => {} }, query: async () => [] } as unknown as FirestoreReader
  let revision = 0
  const kept = (query: string): KeptHistory => ({ query, documents: keptRows.map(named).reverse(), token: 'token' as unknown as WatchResumeToken })
  const history = new HistoryReader(dialog(top, topId), reader, snapshot => { published.push(snapshot) }, () => ++revision, () => false, () => true, () => [], kept)
  history.start()
  return { history, published, events: () => watches[0]! }
}
type Stale = HistorySnapshot & { keptStale?: boolean }

test('#294 a kept page older than the room is drawn at once, marked stale, and the first current snapshot replaces it unmarked', () => {
  const room = opened(5, [1, 2, 3])
  const first = room.published.at(-1) as Stale | undefined
  assert.equal(first?.status, 'ready', 'drawn at once, not an empty window')
  assert.deepEqual(first?.messages.map(message => message.id), ['m1', 'm2', 'm3'])
  assert.equal(first?.keptStale, true, 'the window knows it lacks what came while closed')
  room.events().snapshot(rows(1, 2, 3, 4, 5)); room.events().state('ready')
  const live = room.history.snapshot as Stale
  assert.deepEqual(live.messages.map(message => message.id), ['m1', 'm2', 'm3', 'm4', 'm5'])
  assert.equal(live.keptStale, undefined); assert.equal(live.kept, undefined)
})

test('#294 no listen within 15 s (or the network away): the kept page stops being stale and the room is decided on it, as before', () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const slow = opened(5, [1, 2, 3])
    mock.timers.tick(14_999); assert.equal((slow.history.snapshot as Stale).keptStale, true)
    mock.timers.tick(1); assert.equal((slow.history.snapshot as Stale).keptStale, undefined); assert.equal(slow.history.snapshot.kept, true)
  } finally { mock.timers.reset() }
})

test('#294 the window draws a stale page at the bottom, or where the room was left with nothing unread, and decides no entry, notice or left place on it, nor reads from it', () => {
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  const stale = widget.indexOf('} else if (next.keptStale && firstUnread.current === undefined) {')
  assert.ok(stale > 0, 'a stale page has its own branch')
  assert.ok(stale < widget.indexOf('} else if (firstUnread.current === undefined && entryNoteFor('), 'before the notice and the unread entry are decided')
  const branch = widget.slice(stale, widget.indexOf('} else if (firstUnread.current === undefined && entryNoteFor('))
  assert.match(branch, /pendingScroll\.current = left \? .+ : 'bottom'; bottom\.current = !left; holdPlace\.current = left/)
  assert.doesNotMatch(branch, /openAt|firstUnread\.current = /, 'drawn, not decided')
  assert.match(widget, /visibleReadEnabled\(\{ historyReady: historyReady && !history\.keptStale,/, 'nothing is read from a stale page')
})

test('#294 a kept page that ends with the room\'s newest message is not stale, though that message\'s id sorts before the chat\'s', () => {
  const named = (index: number): FirestoreDocument => ({ ...doc(index), name: `${documents}/chats/${chatId}/messages/a${index}` })
  const room = opened(3, [1, 2, 3], named, 'a3')
  const first = room.published.at(-1) as Stale | undefined
  assert.equal(first?.status, 'ready'); assert.equal(first?.kept, true); assert.equal(first?.keptStale, undefined, 'nothing came while it was closed')
})

test('#294 a room left again before the listen answered keeps the page it was opened with, so the next opening is not an empty window', () => {
  // Phase1 12-19: a room opened and left within the half second its listen took came back empty for as long as the next one took.
  const room = opened(3, [1, 2, 3])
  const again = room.history.keep()
  assert.deepEqual(again?.documents.map(value => value.name), [3, 2, 1].map(index => doc(index).name))
  assert.equal(again?.token as unknown, 'token', 'resumed from where that page stood')
  const stale = opened(5, [1, 2, 3])
  assert.equal(stale.history.keep()?.documents.length, 3, 'a page that lacks what came since, too')
  const fresh = opened(3, [1, 2, 3]); fresh.events().snapshot(rows(1, 2)); fresh.events().resumeToken?.('later' as unknown as WatchResumeToken)
  assert.deepEqual([fresh.history.keep()?.documents.length, fresh.history.keep()?.token as unknown], [2, 'later'], 'once answered, what the listen said')
})
