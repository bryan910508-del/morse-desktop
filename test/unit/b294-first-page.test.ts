import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { HistoryReader } from '../../src/main/accounts/history-reader'
import type { KeptHistory } from '../../src/main/accounts/kept-histories'
import type { FirestoreReader, WatchEvents } from '../../src/main/network/firestore-rpc'
import { documents, type FirestoreDocument, type ReadDialog } from '../../src/main/network/firestore-values'

// Backlog #294 ① (0.241.60, the user 12-17): the first opening of a room after Morse starts stood empty 2.6–3.4 s, about
// 0.8 s of it for the 81 messages the first answer brought. tdesktop reads 30 for a room opened at its end
// (kMessagesPerPageFirst, history_widget.cpp:225, :5012-5014) and a whole page for one with unread messages
// (:5000-5011) and for every page after (kMessagesPerPage). Morse's whole page is 80.
const chatId = 'chat1', me = 'me', peer = 'peer', base = 1_750_000_000
const doc = (n: number): FirestoreDocument => ({
  name: `${documents}/chats/${chatId}/messages/m${String(n).padStart(3, '0')}`, updateTime: { seconds: '1', nanos: 0 },
  fields: { createdAt: { timestampValue: { seconds: String(base + n), nanos: 0 } }, senderId: { stringValue: peer }, text: { stringValue: `t${n}` },
    type: { stringValue: 'text' }, status: { stringValue: 'sent' } }
} as unknown as FirestoreDocument)
const range = (from: number, to: number): number[] => Array.from({ length: to - from + 1 }, (_, i) => from + i)
interface Watched { limit: number | null; names: string[]; events: WatchEvents; resume: unknown; open: boolean }
function room(numbers: number[], unreadCount = 0, kept: (query: string) => KeptHistory | null = () => null) {
  let server = numbers.map(doc)
  const watches: Watched[] = [], queries: number[] = []
  const newest = (limit: number): Map<string, FirestoreDocument> => new Map([...server].reverse().slice(0, limit).map(row => [row.name, row]))
  const reader = {
    watch: (target: { query?: { structuredQuery: { limit: { value: number } } }; documents?: { documents: string[] } }, _s: AbortSignal, events: WatchEvents, _max: number, _bytes?: number, resume?: unknown) => {
      const watched: Watched = { limit: target.query?.structuredQuery.limit.value ?? null, names: target.documents?.documents ?? [], events, resume, open: true }
      watches.push(watched)
      return () => { watched.open = false }
    },
    query: async (_p: string, structured: { limit: { value: number }; startAt: { values: { timestampValue: { seconds: string } }[] } }) => {
      queries.push(structured.limit.value)
      const before = Number(structured.startAt.values[0]!.timestampValue.seconds) - base
      return [...server].reverse().filter(row => Number((row.fields.createdAt as { timestampValue: { seconds: string } }).timestampValue.seconds) - base < before).slice(0, structured.limit.value)
    }
  } as unknown as FirestoreReader
  const dialog = { summary: { id: chatId, version: '1:0', kind: 'direct', title: 'peer', participantUids: [me, peer], preview: '', unreadCount, markedUnread: false,
    readPositions: {}, readSync: { status: 'ready' }, pinned: false, pinVersion: '', muted: false, archived: false, top: null },
  cutoff: null, participantNames: { [me]: 'me', [peer]: 'peer' }, accountUid: me } as unknown as ReadDialog
  let revision = 0
  const history = new HistoryReader(dialog, reader, () => {}, () => ++revision, undefined, undefined, undefined, kept)
  history.start()
  const tail = (): Watched => watches.filter(watch => watch.open && watch.limit !== null).at(-1)!
  return { history, watches, queries, tail, rows: () => watches.filter(watch => watch.open && watch.limit === null).flatMap(watch => watch.names.map(name => Number(name.slice(-3)))).sort((a, b) => a - b),
    set(next: number[]) { server = next.map(doc) },
    answer() { const watch = tail(); watch.events.resumeToken?.('token' as never); watch.events.snapshot(newest(watch.limit!)); watch.events.state?.('ready') },
    shown: () => history.snapshot.messages.map(message => Number(message.id.slice(1))).sort((a, b) => a - b) }
}

test('#294 ① a room opened at its end asks for 30 messages first, as tdesktop, and says there is more', () => {
  const r = room(range(1, 200))
  assert.equal(r.tail().limit, 31, 'thirty, and one that says whether there is more')
  r.answer()
  assert.deepEqual(r.shown(), range(171, 200))
  assert.equal(r.history.snapshot.hasMore, true); assert.equal(r.history.snapshot.before?.id, 'm171')
  const short = room(range(1, 12)); short.answer()
  assert.deepEqual(short.shown(), range(1, 12)); assert.equal(short.history.snapshot.hasMore, false)
})

test('#294 ① with unread messages the first page is whole, so the first unread is reached without another read', () => {
  const r = room(range(1, 200), 45)
  assert.equal(r.tail().limit, 81); r.answer()
  assert.equal(r.shown().length, 80)
})

test('#294 ① the pages after it are whole, and what came first stays', async () => {
  const r = room(range(1, 200)); r.answer()
  await r.history.older(r.history.snapshot.before!)
  assert.deepEqual(r.queries, [81])
  assert.deepEqual(r.shown(), range(91, 200))
  r.set(range(1, 203)); r.answer()
  assert.deepEqual(r.shown(), range(91, 203), 'new messages join, nothing in the middle is missing')
})

test('#294 ① opened again, a room listens on from what it kept with the query it was kept for, however much is unread now', () => {
  let held: KeptHistory | null = null
  const first = room(range(1, 200)); first.answer(); held = first.history.keep()
  assert.ok(held)
  const key = held!.query
  const again = room(range(1, 200), 3, query => query === key ? held : null)
  assert.deepEqual(again.shown(), range(171, 200), 'drawn from what was kept')
  assert.equal(again.tail().limit, 31, 'a token resumes only the very query it came from'); assert.ok(again.tail().resume)
  const whole = room(range(1, 200), 45); whole.answer(); const wide = whole.history.keep()!
  assert.equal(wide.query, key, 'the room and its cutoff are the key, not the size of the page')
  const back = room(range(1, 200), 0, query => query === wide.query ? wide : null)
  assert.equal(back.tail().limit, 81); assert.equal(back.shown().length, 80)
})

test('#294 ① followed at its end, a room keeps the messages that arriving ones push out of the first page, up to a whole page', () => {
  const r = room(range(1, 200)); r.answer()
  r.set(range(1, 220)); r.answer()
  assert.deepEqual(r.shown(), range(171, 220), 'the ones being read stay')
  assert.deepEqual(r.rows(), range(171, 190), 'and still hear of their edits and deletions')
  assert.equal(r.history.snapshot.before?.id, 'm171'); assert.equal(r.history.snapshot.hasMore, true); assert.equal(r.history.snapshot.newerAvailable, false)
  for (let newest = 240; newest <= 300; newest += 20) { r.set(range(1, newest)); r.answer() }
  assert.deepEqual(r.shown(), range(221, 300), 'eighty, as before'); assert.equal(r.history.snapshot.before?.id, 'm221')
})

test('#294 ① after a gap longer than the first page only the newest stay: no hole in the middle', () => {
  const r = room(range(1, 200)); r.answer()
  r.set(range(1, 260)); r.answer()
  assert.deepEqual(r.shown(), range(231, 260)); assert.equal(r.history.snapshot.before?.id, 'm231')
  assert.deepEqual(r.rows(), [])
})

test('#294 ① read further up, such a gap leaves the window where it is, with newer messages to read down to', async () => {
  const r = room(range(1, 200)); r.answer()
  await r.history.older(r.history.snapshot.before!)
  r.set(range(1, 260)); r.answer()
  assert.deepEqual(r.shown(), range(91, 200), 'nothing is put under a hole')
  assert.equal(r.history.snapshot.newerAvailable, true)
  r.set(range(1, 261)); r.answer()
  assert.deepEqual(r.shown(), range(91, 200)); assert.equal(r.history.snapshot.newerAvailable, true)
})

test('#294 ① a message deleted from a short room goes, the oldest too', () => {
  const r = room(range(1, 5)); r.answer()
  r.set(range(2, 5)); r.answer()
  assert.deepEqual(r.shown(), range(2, 5)); assert.equal(r.history.snapshot.hasMore, false)
})

test('#294 ① thirty short messages that do not fill the window bring the page above without a scroll', () => {
  // tdesktop checks after every change of the list's size (preloadHistoryIfNeeded); here a list too short to scroll
  // would never ask, since only a scroll did.
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(widget, /if \(!settled \|\| history\.status !== 'ready' \|\| history\.kept \|\| history\.keptStale \|\| firstUnread\.current === undefined \|\| entryJump\.current\) return\n\s*if \(element && element\.scrollTop < olderWithin\) void loadOlder\(bottom\.current, true\)/)
  assert.match(widget, /if \(element\.scrollTop < olderWithin\) void loadOlder\(\)/, 'the same distance as a scroll')
  assert.match(widget, /async function loadOlder\(atBottom = false, itself = false\): Promise<void> \{/)
  assert.match(widget, /pagingRef\.current = true; setPaging\(true\); bottom\.current = atBottom/, 'a room at its end stays there')
})

test('#294 ① a room read further up and left opens again with what it showed, up to a whole page: its left place is in it', async () => {
  // tdesktop keeps every message a History loaded while it runs, and where it was scrolled (scrollTopItem, history.h:503-508).
  // Phase1 12-19: with only the first thirty kept, a room left further up than those opened at its end.
  const first = room(range(1, 200)); first.answer()
  await first.history.older(first.history.snapshot.before!)
  const held = first.history.keep()
  const again = room(range(1, 200), 0, query => query === held?.query ? held : null)
  assert.deepEqual(again.shown(), range(121, 200), 'drawn at once, eighty as before the first page was thirty')
  assert.equal(again.tail().limit, 31); assert.equal(again.history.snapshot.before?.id, 'm121'); assert.equal(again.history.snapshot.hasMore, true, 'there is more above')
  again.answer()
  assert.deepEqual(again.shown(), range(121, 200)); assert.deepEqual(again.rows(), range(121, 170), 'edits and deletions of the older ones are heard'); assert.equal(again.history.snapshot.hasMore, true)
  await again.history.older(again.history.snapshot.before!)
  assert.deepEqual(again.shown(), range(41, 200))
  const twice = again.history.keep(); assert.deepEqual([twice?.documents.length, twice?.older?.length], [31, 50], 'and left once more')
})

test('#294 ① a room shown to its first message opens again with no more above', async () => {
  const first = room(range(1, 50)); first.answer(); await first.history.older(first.history.snapshot.before!)
  assert.deepEqual([first.shown().length, first.history.snapshot.hasMore], [50, false]); const held = first.history.keep()
  const again = room(range(1, 50), 0, () => held)
  assert.deepEqual([again.shown().length, again.history.snapshot.hasMore], [50, false]); again.answer(); assert.deepEqual([again.shown().length, again.history.snapshot.hasMore], [50, false])
})

test('#294 ① what was shown further up is not put under a hole: after a long gap, or in a window that no longer reaches the newest', async () => {
  const first = room(range(1, 200)); first.answer(); await first.history.older(first.history.snapshot.before!)
  const held = first.history.keep()
  const again = room(range(1, 260), 0, query => query === held?.query ? held : null); again.answer()
  assert.deepEqual(again.shown(), range(231, 260)); assert.equal(again.history.snapshot.before?.id, 'm231')
  first.set(range(1, 260)); first.answer()
  assert.equal(first.history.snapshot.newerAvailable, true); assert.equal(first.history.keep()?.older, undefined)
  const short = room(range(1, 12)); short.answer(); assert.equal(short.history.keep()?.older, undefined)
})

test('#294 a kept page that lacks what came since is drawn where the room was left, when nothing in it is unread', () => {
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(widget, /const left = dialogRef\.current\?\.unreadCount \? null : placeToOpen\(leftPlace\.current, next\.messages\.map\(message => message\.id\)\)\n\s*pendingScroll\.current = left \? \{ key: left\.messageId, distance: left\.distance \} : 'bottom'; bottom\.current = !left; holdPlace\.current = left\n/)
})

test('#659 pages a room asks for by itself never push its newest messages out; the person\'s own scroll still goes further up', async () => {
  // A topic with few messages in a large group: the window never fills with its rows, and the room read on by itself, 80 at a time, until the
  // topic's newest were gone from view (historyLimit).
  const r = room(range(1, 900)), full = (): boolean => (r.history.snapshot as { full?: true }).full === true
  r.answer(); let pages = 0
  while (!full() && r.history.snapshot.hasMore && pages < 9) { await r.history.older(r.history.snapshot.before!); pages++ }
  assert.equal(pages, 3); assert.equal(r.shown().at(-1), 900); assert.equal(r.shown().length, 270); assert.equal(r.history.snapshot.newerAvailable, false)
  await r.history.older(r.history.snapshot.before!); assert.equal(r.shown().length, 320); assert.equal(r.history.snapshot.newerAvailable, true)
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(widget, /!value\.hasMore \|\| !value\.before \|\| \(itself && value\.full\)\) return/)
  assert.match(widget, /if \(event\.deltaY < 0 && element\.scrollTop <= 0\) void loadOlder\(\)\n\s+else if \(event\.deltaY > 0 && element\.scrollHeight - element\.scrollTop - element\.clientHeight <= 1\) void loadNewer\(\)/)
})

test('messages that new ones push out of the newest page are not deleted: their pictures stay on this device', () => {
  const r = room(range(1, 200)), gone: number[] = []
  ;(r.history as unknown as { photosGone(docs: FirestoreDocument[]): void }).photosGone = docs => { gone.push(...docs.map(row => Number(row.name.slice(-3)))) }
  r.answer(); r.set(range(1, 201)); r.answer()
  assert.deepEqual(gone, [], 'one more came')
  r.set(range(1, 260)); r.answer()
  assert.deepEqual(gone, [], 'more came than the page holds')
  r.set(range(1, 260).filter(n => n !== 250)); r.answer()
  assert.deepEqual(gone, [250], 'a deleted one is')
})
