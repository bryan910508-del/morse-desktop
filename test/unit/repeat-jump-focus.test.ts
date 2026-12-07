import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { HistoryReader } from '../../src/main/accounts/history-reader'
import type { FirestoreReader, WatchEvents } from '../../src/main/network/firestore-rpc'
import { documents, pageSize, type FirestoreDocument, type ReadDialog } from '../../src/main/network/firestore-values'
import type { HistorySnapshot, MessagePosition } from '../../src/shared/model'
import * as entries from '../../src/shared/unread-entry'

// Review 11-25 12:0x (cross-check of Android's B-hole-1): a jump to the message the room is already centred on — the same
// reply quote, search result or notice pressed again after scrolling away, no page read up or down since — moved nothing:
// main's snapshot came with the same focusMessageId, and the window only centres and marks a focus that changed
// (history-widget.tsx `next.focusMessageId !== previous.focusMessageId`). tdesktop shows the message every time:
// showHistory, the message loaded (isReadyFor), sets it and scrolls to countInitialScrollTop — the item's own top, and
// its highlight (history_widget.cpp:3259-3305 · :8445-8470 @42f8a36d4). Desktop's inquiry room already counts each jump
// (focus {id, seq}, channel-inquiries.ts:875); the chat's history says the same with focusSeq.
const chatId = 'chat1', me = 'me', peer = 'peer'
const dialog = {
  summary: { id: chatId, version: '1:0', kind: 'direct', title: 'peer', participantUids: [me, peer], preview: '', unreadCount: 0, markedUnread: false,
    readPositions: {}, readSync: { status: 'ready' }, pinned: false, pinVersion: '', muted: false, archived: false, top: null },
  cutoff: null, participantNames: { [me]: '나', [peer]: '상대' }, accountUid: me
} as unknown as ReadDialog
const message = (id: string, seconds: number): FirestoreDocument => ({
  name: `${documents}/chats/${chatId}/messages/${id}`, updateTime: { seconds: String(seconds), nanos: 0 },
  fields: { createdAt: { timestampValue: { seconds: String(seconds), nanos: 0 } }, senderId: { stringValue: peer }, type: { stringValue: 'text' }, text: { stringValue: id } }
} as unknown as FirestoreDocument)
const idOf = (doc: FirestoreDocument) => doc.name.split('/').at(-1)!
const key = (doc: FirestoreDocument): [number, string] => [Number((doc.fields.createdAt as { timestampValue: { seconds: string } }).timestampValue.seconds), idOf(doc)]
const compare = (a: [number, string], b: [number, string]) => a[0] - b[0] || (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0)
const tick = () => new Promise(resolve => setImmediate(resolve))

// The messages m001…m200, one a second — except m080 and m081, the same moment, on the jump window's edge.
function store(count = 200) {
  const docs = Array.from({ length: count }, (_, n) => message(`m${String(n + 1).padStart(3, '0')}`, n + 1 === 81 ? 80 : n + 1))
  const tails: WatchEvents[] = []
  const reader = {
    async query(_parent: string, query: { orderBy: { direction: string }[]; startAt?: { before: boolean; values: [{ timestampValue: { seconds: string } }, { referenceValue: string }] }; limit: { value: number } }) {
      const ascending = query.orderBy[0]!.direction === 'ASCENDING'
      let rows = [...docs].sort((a, b) => compare(key(a), key(b)))
      if (!ascending) rows.reverse()
      if (query.startAt) {
        const cursor: [number, string] = [Number(query.startAt.values[0].timestampValue.seconds), query.startAt.values[1].referenceValue.split('/').at(-1)!]
        rows = rows.filter(doc => { const c = compare(key(doc), cursor); return ascending ? (query.startAt!.before ? c >= 0 : c > 0) : (query.startAt!.before ? c <= 0 : c < 0) })
      }
      return rows.slice(0, query.limit.value)
    },
    watch(target: { query?: unknown; documents?: { documents: string[] } }, _signal: AbortSignal, events: WatchEvents, _max?: number, _bytes?: number, resume?: unknown) {
      // As FirestoreReader.watch: a listen with nothing to resume says «loading» as it starts (relisten, firestore-rpc.ts).
      if (target.query && !resume) events.state('loading')
      if (target.query) { tails.push(events); setImmediate(() => events.snapshot(new Map([...docs].sort((a, b) => compare(key(b), key(a))).slice(0, pageSize + 1).map(doc => [doc.name, doc])))) }
      else setImmediate(() => events.snapshot(new Map(docs.filter(doc => target.documents!.documents.includes(doc.name)).map(doc => [doc.name, doc]))))
      return () => {}
    }
  } as unknown as FirestoreReader
  return { docs, tails, reader }
}
const at = (n: number, seconds = n): MessagePosition => ({ seconds, nanoseconds: 0, id: `m${String(n).padStart(3, '0')}` })
async function opened(count = 200) {
  const world = store(count)
  let revision = 0
  const history = new HistoryReader(dialog, world.reader, () => {}, () => ++revision)
  history.start(); await tick(); await tick()
  return { ...world, history }
}
type Focus = Pick<HistorySnapshot, 'focusMessageId'> & { focusSeq?: number }

test('main: each jump gives its focus a new number, the same message too', async () => {
  const { history } = await opened()
  const first = await history.jump(at(95)) as HistorySnapshot & Focus; await tick()
  const second = await history.jump(at(95)) as HistorySnapshot & Focus; await tick()
  assert.equal(first.focusMessageId, 'm095'); assert.equal(second.focusMessageId, 'm095')
  assert.equal(typeof first.focusSeq, 'number', 'focusSeq')
  assert.notEqual(second.focusSeq, first.focusSeq, 'pressed again: a new jump')
  const listened = history.snapshot as HistorySnapshot & Focus
  assert.equal(listened.focusSeq, second.focusSeq, 'the same jump while nothing else moves')
  history.close()
})

test('the window: a focus moved when its message or its jump is new', () => {
  const moved = (entries as Record<string, unknown>).focusMoved as ((previous: Focus, next: Focus) => boolean) | undefined
  assert.equal(typeof moved, 'function', 'focusMoved')
  assert.equal(moved!({ focusMessageId: 'a', focusSeq: 1 }, { focusMessageId: 'a', focusSeq: 2 }), true, 'the same message, pressed again')
  assert.equal(moved!({ focusMessageId: 'a', focusSeq: 1 }, { focusMessageId: 'b', focusSeq: 2 }), true, 'another message')
  assert.equal(moved!({}, { focusMessageId: 'a', focusSeq: 1 }), true, 'a first jump')
  assert.equal(moved!({ focusMessageId: 'a', focusSeq: 1 }, { focusMessageId: 'a', focusSeq: 1 }), false, 'the same jump, a later snapshot (a message came, a read)')
  assert.equal(moved!({ focusMessageId: 'a', focusSeq: 1 }, {}), false, 'no focus')
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(widget, /\} else if \(focusMoved\(previous, next\)\) \{\n/)
  assert.doesNotMatch(widget, /\} else if \(next\.focusMessageId && next\.focusMessageId !== previous\.focusMessageId\) \{/)
})
