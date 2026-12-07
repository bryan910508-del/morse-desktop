import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { InquiryHistory } from '../../src/main/accounts/inquiry-history'
import type { WatchEvents } from '../../src/main/network/firestore-rpc'
import { documents, ReadFailure, type FirestoreDocument, type WireObject } from '../../src/main/network/firestore-values'

// Self-review 7 (reports/desktop/2026-11-15-self-review-7.md; review 15:0x for R5 · R6, review 15:3x for R1 · R2 · R3).
// R1: FirestoreReader.query takes at most 81 rows an answer (firestore-rpc.ts:1131); a page of 120 + 1 failed in every room of
// more than 381 messages. A page is a chat's 80 now.
// R2: «최근 메시지로 이동» or a send from a window that does not reach the newest left the room in the middle of the live page.
// R3: right after it, the window it let go was still the one pages were read from.
// R5: a read around a message that something newer supersedes (latest, another around, the room closing) ended with the
// read's cancellation thrown — a search result that was let go said «메시지로 이동하지 못했습니다». It ends quietly now, as
// a page read up or down does, and says it did not move the window.
// R6: a window joined to the live page kept every message that slid out of the newest 300, with a watch each, without the
// 600 limit a page read up keeps: an open room grew without bound. The joined window keeps the 600 newest now.
const room = `${documents}/channelInquiries/q1`, base = 1_790_000_000
const message = (n: number): FirestoreDocument => ({ name: `${room}/messages/m${String(n).padStart(4, '0')}`, updateTime: { seconds: String(base + n), nanos: 0 },
  fields: { senderId: { stringValue: 'owner1' }, text: { stringValue: `${n}` }, createdAt: { timestampValue: { seconds: String(base + n), nanos: 0 } } } } as unknown as FirestoreDocument)
function rig(total: number, held = false) {
  const all = Array.from({ length: total }, (_, index) => message(index + 1))
  const tails: WatchEvents[] = []
  const reader = {
    watch: (target: { query?: unknown }, _signal: AbortSignal, events: WatchEvents) => { if (target.query) tails.push(events); return () => {} },
    query: (_parent: string, query: WireObject, signal: AbortSignal) => new Promise<FirestoreDocument[]>((resolve, reject) => {
      // A real read ends with a cancellation when its signal is aborted.
      const q = query as { orderBy: [{ direction: string }]; limit: { value: number }; startAt?: { before: boolean; values: [{ timestampValue: { seconds: string } }] } }
      const at = Number(q.startAt?.values[0].timestampValue.seconds ?? Infinity), ascending = q.orderBy[0].direction === 'ASCENDING', before = q.startAt?.before
      const rows = all.filter(doc => { const s = Number(doc.fields.createdAt!.timestampValue!.seconds); return ascending ? (before ? s >= at : s > at) : (before ? s <= at : s < at) })
      const answer = (ascending ? rows : rows.reverse()).slice(0, q.limit.value)
      signal.addEventListener('abort', () => reject(new ReadFailure('cancelled')), { once: true })
      // FirestoreReader.query: an answer of more than 81 documents is refused.
      if (!held) setImmediate(() => answer.length > 81 ? reject(new ReadFailure('data')) : resolve(answer))
    }),
  }
  let changes = 0
  const history = new InquiryHistory(reader as never, 'q1', () => null, new AbortController().signal, { changed: () => { changes++ }, state: () => {} })
  history.start()
  const live = (from: number, to: number) => tails.at(-1)!.snapshot(new Map(all.slice(from - 1, to).map(doc => [doc.name, doc])))
  return { all, history, live, tails, changes: () => changes }
}
const position = (n: number) => ({ seconds: base + n, nanoseconds: 0, id: `m${String(n).padStart(4, '0')}` })

test('R5: a read around a message that is superseded ends quietly and says it did not move', async () => {
  const { history, live } = rig(1000, true)
  live(701, 1000)
  const moved = history.around(position(5)) as Promise<unknown>
  history.latest()
  assert.equal(await moved.then(value => value, () => 'thrown'), false, 'let go: no failure, and the window did not move')
  assert.equal(history.window.newerAvailable, false)
})

test('R5: a read around a message that lands says it moved', async () => {
  const { history, live } = rig(1000)
  live(701, 1000)
  assert.equal(await history.around(position(5)), true)
  assert.equal(history.window.newerAvailable, true)
})

test('R6: a window joined to the live page keeps at most 600 rows as new messages come', async () => {
  const { history, live, all } = rig(2000)
  live(701, 1000)
  await history.older()
  assert.equal(history.rows.size, 380)
  for (let newest = 1050; newest <= 1400; newest += 50) live(newest - 299, newest)
  assert.ok(history.rows.size <= 600, `held ${history.rows.size}`)
  assert.equal(history.window.hasMore, true, 'what it gave up can be read up again')
  const names = [...history.rows.keys()].sort()
  assert.equal(names.at(-1), all[1399]!.name, 'the newest stays')
  assert.equal(history.window.newerAvailable, false, 'it still reaches the newest')
})

test('R1: reading up a room of more than 381 messages takes pages the reader answers', async () => {
  const { history, live } = rig(500)
  live(201, 500)
  await history.older(); await history.older()
  assert.equal(history.rows.size, 460, 'two pages of 80 above the newest 300')
  assert.equal(history.window.hasMore, true)
  await history.around(position(100))
  for (let page = 0; page < 6 && history.window.newerAvailable; page++) await history.newer()
  assert.equal(history.window.newerAvailable, false, 'read down to the newest')
})

test('R3: right after «최근 메시지로 이동» from a window read around a message, no page is read from that window', async () => {
  const { history, live, tails } = rig(1000)
  live(701, 1000)
  await history.around(position(100))
  assert.equal(history.window.newerAvailable, true)
  history.latest()
  // Self-review 8 F1: it does not reach the newest until the live page answers.
  assert.deepEqual([history.window.newerAvailable, history.window.hasMore], [true, false], 'the window it let go is not read from')
  const before = history.rows.size
  await history.newer(); await history.older()
  assert.equal(history.rows.size, before, 'nothing read before the live page answers')
  tails.at(-1)!.snapshot(new Map(Array.from({ length: 300 }, (_, index) => message(701 + index)).map(doc => [doc.name, doc])))
  assert.equal(history.rows.size, 300)
  assert.equal(history.window.hasMore, true, 'then it reads up from the live page')
})

test('R2: «최근 메시지로 이동» and a send from such a window stand at the end once the live page is here', () => {
  const panel = readFileSync('src/renderer/src/channels/channel-inquiry-panel.tsx', 'utf8')
  assert.match(panel, /const toLatest = \(\): void => \{ toEnd\.current = true; void window\.morse\.inquiryLatest\(/)
  assert.match(panel, /if \(!toEnd\.current \|\| thread\?\.newerAvailable \|\| !element\) return\n    toEnd\.current = false\n    follower\.toBottom\(element\); setAway\(false\)/)
  assert.match(panel, /if \(waiting\.length > sentCount\.current && thread\?\.newerAvailable\) toLatest\(\)/)
  // Review 08:4x: ↓ is goDown — the same two steps, and a room holding its reading lets it go (inquiry-held-down.test.ts).
  assert.match(panel, /const goDown = \(\): void => \{\n {4}const element = list\.current\n {4}if \(thread\?\.newerAvailable\) toLatest\(\)\n[^\n]*\n {4}if \(element\) follower\.toBottom\(element\)\n {2}\}/)
  assert.match(panel, /onClick=\{goDown\}/)
})
