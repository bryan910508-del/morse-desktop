import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { HistoryReader } from '../../src/main/accounts/history-reader'
import type { FirestoreReader, WatchEvents } from '../../src/main/network/firestore-rpc'
import { documents, pageSize, type FirestoreDocument, type ReadDialog } from '../../src/main/network/firestore-values'

// #479 (12-21 15:0x, reports/desktop/2026-12-21-479-unread-few-blank.md): a room whose read position is older than its first
// page waited for three reads one after the other — the first page, then the first unread's search, then the page around it
// (4.5-7 s drawn as nothing on Phase1). tdesktop's first request already goes around the read position
// (firstLoadMessages, history_widget.cpp:5303-5325; History::loadAroundId, history.cpp:2345-2349). Here the search and the
// read around start with the room's first page, so the jump takes the longer of the two, not their sum; and the read around
// is left out when fewer rows than one search page follow the read position, since the first page then holds the boundary.
const chatId = 'chat1', me = 'me', peer = 'peer'
const dialog = {
  summary: { id: chatId, version: '1:0', kind: 'direct', title: 'peer', participantUids: [me, peer], preview: '', unreadCount: 3, markedUnread: false,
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

function world(count = 200) {
  const docs = Array.from({ length: count }, (_, n) => message(`m${String(n + 1).padStart(3, '0')}`, n + 1))
  let queries = 0, listened = false
  const reader = {
    async query(_parent: string, query: { where?: { fieldFilter?: { value: { timestampValue: { seconds: string; nanos?: number } } } }; orderBy: { direction: string }[]; startAt?: { before: boolean; values: [{ timestampValue: { seconds: string } }, { referenceValue: string }] }; limit: { value: number } }) {
      queries++
      const ascending = query.orderBy[0]!.direction === 'ASCENDING'
      let rows = [...docs].sort((a, b) => compare(key(a), key(b)))
      if (!ascending) rows.reverse()
      const from = query.where?.fieldFilter?.value?.timestampValue
      if (from) rows = rows.filter(doc => key(doc)[0] >= Number(from.seconds))
      if (query.startAt) {
        const cursor: [number, string] = [Number(query.startAt.values[0].timestampValue.seconds), query.startAt.values[1].referenceValue.split('/').at(-1)!]
        rows = rows.filter(doc => { const c = compare(key(doc), cursor); return ascending ? (query.startAt!.before ? c >= 0 : c > 0) : (query.startAt!.before ? c <= 0 : c < 0) })
      }
      return rows.slice(0, query.limit.value)
    },
    watch(target: { query?: unknown; documents?: { documents: string[] } }, _signal: AbortSignal, events: WatchEvents, max = pageSize + 1, _bytes?: number, resume?: unknown) {
      if (target.query && !resume) events.state('loading')
      if (target.query) setImmediate(() => { listened = true; events.snapshot(new Map([...docs].sort((a, b) => compare(key(b), key(a))).slice(0, max).map(doc => [doc.name, doc]))) })
      else setImmediate(() => events.snapshot(new Map(docs.filter(doc => target.documents!.documents.includes(doc.name)).map(doc => [doc.name, doc]))))
      return () => {}
    }
  } as unknown as FirestoreReader
  let revision = 0
  const history = new HistoryReader(dialog, reader, () => {}, () => ++revision)
  return { history, queries: () => queries, listened: () => listened }
}
type Prepared = { target: Promise<{ id: string } | null>; around: Promise<unknown> | null }
type Early = { prepareUnread(cursor: { at: number; id: string }, self: string): void; preparedUnread(cursor: { at: number; id: string }): Prepared | null }

test('#479 a room read up to an older message starts its first unread\'s search and the read around it with its first page', async () => {
  const { history, queries, listened } = world()
  history.start()
  const early = history as unknown as Early
  assert.equal(typeof early.prepareUnread, 'function')
  early.prepareUnread({ at: 100_000, id: 'm100' }, me)
  for (let i = 0; i < 6; i++) await tick()
  const prepared = early.preparedUnread({ at: 100_000, id: 'm100' })
  assert.ok(prepared, 'kept for the jump')
  assert.equal((await prepared.target)?.id, 'm101')
  assert.ok(prepared.around, '100 rows follow the read position: more than one search page, so the read around goes too')
  await prepared.around
  assert.equal(queries(), 3, 'the search (one page) and the two halves around it')
  assert.ok(listened())
  // The jump after the first page asks the server nothing more.
  const before = queries()
  await history.jump({ seconds: 101, nanoseconds: 0, id: 'm101' } as never, undefined, prepared.around as never)
  assert.equal(queries(), before, 'the rows read around come from the early read')
  assert.equal(history.snapshot.focusMessageId, 'm101')
  assert.equal(history.snapshot.messages[0]?.id, 'm062')
  assert.equal(early.preparedUnread({ at: 100_000, id: 'm100' }), null, 'taken once')
  history.close()
})

test('#479 with fewer rows than one search page after the read position the first page holds the boundary: no read around', async () => {
  const { history, queries } = world()
  history.start()
  const early = history as unknown as Early
  early.prepareUnread({ at: 190_000, id: 'm190' }, me)
  for (let i = 0; i < 6; i++) await tick()
  const prepared = early.preparedUnread({ at: 190_000, id: 'm190' })
  assert.equal((await prepared!.target)?.id, 'm191')
  assert.equal(prepared!.around, null)
  assert.equal(queries(), 1)
  history.close()
})

test('#479 a cursor other than the prepared one is not taken; a closed room keeps nothing', async () => {
  const { history } = world()
  history.start()
  const early = history as unknown as Early
  early.prepareUnread({ at: 100_000, id: 'm100' }, me)
  assert.equal(early.preparedUnread({ at: 120_000, id: 'm120' }), null)
  early.prepareUnread({ at: 100_000, id: 'm100' }, me); history.close()
  assert.equal(early.preparedUnread({ at: 100_000, id: 'm100' }), null)
})

test('#479 main prepares the unread entry as it opens a room with unread, and its jump takes what was prepared', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  const open = session.slice(session.indexOf('  private openHistory(dialog: ReadDialog)'), session.indexOf('  private unreadMarkOpening'))
  assert.match(open, /history\.start\(\)[\s\S]*prepareUnread\(/, 'after the listen starts')
  const jump = session.slice(session.indexOf('  async jumpUnread(chatId: string)'), session.indexOf('  async jumpMessage(chatId: string'))
  assert.match(jump, /preparedUnread\(cursor\)/)
  assert.ok(jump.indexOf('preparedUnread(cursor)') < jump.indexOf('await liveOrLater(history)'))
})
