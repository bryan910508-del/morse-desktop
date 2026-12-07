import assert from 'node:assert/strict'
import { test } from 'node:test'
import { EntryWait, type WaitingHistory } from '../../src/main/accounts/entry-wait'
import { HistoryReader, JumpFailure } from '../../src/main/accounts/history-reader'
import type { FirestoreReader, WatchEvents } from '../../src/main/network/firestore-rpc'
import { documents, type FirestoreDocument, type ReadDialog } from '../../src/main/network/firestore-values'
import type { HistorySnapshot, MessagePosition } from '../../src/shared/model'

// B606 덧 (reports/desktop/2026-11-12-1217-self-review.md #3 · #5 · #7, review 20:3x).
const chatId = 'chat1', me = 'me', peer = 'peer', base = 1_750_000_000
const doc = (index: number, from = peer): FirestoreDocument => ({
  name: `${documents}/chats/${chatId}/messages/m${String(index).padStart(3, '0')}`, updateTime: { seconds: '1', nanos: 0 },
  fields: { createdAt: { timestampValue: { seconds: String(base + index), nanos: 0 } }, senderId: { stringValue: from }, text: { stringValue: 'x' }, type: { stringValue: 'text' }, status: { stringValue: 'sent' } }
} as unknown as FirestoreDocument)
const dialog = { summary: { id: chatId, version: '1:0', kind: 'direct', title: 'peer', participantUids: [me, peer], preview: '', unreadCount: 0, markedUnread: false,
  readPositions: {}, readSync: { status: 'ready' }, pinned: false, pinVersion: '', muted: false, archived: false, top: null },
cutoff: null, participantNames: { [me]: 'me', [peer]: 'peer' }, accountUid: me } as unknown as ReadDialog
const tick = () => new Promise(resolve => setTimeout(resolve, 0))
function opened(query: (structured: Record<string, unknown>) => Promise<FirestoreDocument[]>) {
  const watches: WatchEvents[] = []
  const reader = { watch: (_t: unknown, _s: AbortSignal, events: WatchEvents) => { watches.push(events); queueMicrotask(() => { events.snapshot(new Map([doc(1)].map(row => [row.name, row]))); events.state('ready') }); return () => {} },
    query: async (_parent: string, structured: Record<string, unknown>) => query(structured) } as unknown as FirestoreReader
  let revision = 0
  const history = new HistoryReader(dialog, reader, () => {}, () => ++revision)
  history.start()
  return { history, events: () => watches[0]! }
}

test('#3 my own rows filling the first 20 after the read position: the next 20 are read (at most 3 pages)', async () => {
  const asked: Record<string, unknown>[] = []
  // 1..45 are mine, 46 is someone else's; each page is 20 rows ascending after the last one read.
  const all = Array.from({ length: 50 }, (_, i) => doc(i + 1, i + 1 === 46 ? peer : me))
  const page = (structured: Record<string, unknown>) => {
    asked.push(structured)
    const startAt = structured.startAt as { values: [unknown, { referenceValue: string }] } | undefined
    const from = startAt ? all.findIndex(row => row.name === startAt.values[1].referenceValue) + 1 : 0
    return Promise.resolve(all.slice(from, from + 20).reverse())
  }
  const room = opened(page); await tick()
  const target = await room.history.unreadTarget({ at: base * 1000, id: '' }, me)
  assert.equal(target?.id, 'm046'); assert.equal(asked.length, 3)
  // Nothing within three pages: no target, and no fourth read.
  const none = Array.from({ length: 80 }, (_, i) => doc(i + 1, me)); asked.length = 0
  const far = opened(structured => { asked.push(structured); const startAt = structured.startAt as { values: [unknown, { referenceValue: string }] } | undefined
    const from = startAt ? none.findIndex(row => row.name === startAt.values[1].referenceValue) + 1 : 0
    return Promise.resolve(none.slice(from, from + 20).reverse()) }); await tick()
  assert.equal(await far.history.unreadTarget({ at: base * 1000, id: '' }, me), null); assert.equal(asked.length, 3)
  // A short page ends the search at once.
  asked.length = 0
  const short = opened(structured => { asked.push(structured); return Promise.resolve([doc(2, me), doc(1, me)]) }); await tick()
  assert.equal(await short.history.unreadTarget({ at: base * 1000, id: '' }, me), null); assert.equal(asked.length, 1)
})

test('#5 a page being read is waited for once before the waiting entry jumps', async () => {
  let release: () => void = () => {}, idleDone: () => void = () => {}
  const order: string[] = []
  const history = { moves: 0, nextLive: () => new Promise<void>(done => { release = done }),
    idle: () => { order.push('idle'); return order.filter(x => x === 'idle').length === 1 ? new Promise<void>(done => { idleDone = done }) : Promise.resolve() },
    messageTarget: async () => { order.push('target'); return { seconds: 1, nanoseconds: 0, id: 't' } as MessagePosition },
    jump: async () => { order.push('jump'); return {} as HistorySnapshot } } as WaitingHistory
  const waits = new EntryWait(() => history)
  waits.arm(history, 't')
  release(); await tick()
  assert.deepEqual(order, ['idle'], 'nothing is read while the page is')
  idleDone(); await tick(); await tick()
  assert.deepEqual(order, ['idle', 'target', 'idle', 'jump'])
})

test('#7 a jump cut short by the listen starting again says so; one the person moved away from ends quietly', async () => {
  // The read around asks two queries; both are answered after the listen started again.
  const pending: Array<(rows: FirestoreDocument[]) => void> = []
  const room = opened(() => new Promise(done => { pending.push(done) })); await tick()
  const jumping = room.history.jump({ seconds: base - 100, nanoseconds: 0, id: 'old' }).then(() => null, error => error)
  room.events().reconnecting!() // cancelPage
  for (const done of pending.splice(0)) done([])
  const failure = await jumping
  assert.ok(failure instanceof JumpFailure); assert.equal(failure.code, 'network')
  assert.equal(failure.message, '메시지로 이동하지 못했습니다. 연결을 확인한 뒤 다시 시도해 주세요.')
  // The person pressed «최신 메시지» meanwhile (latest → a move): no notice.
  const later: Array<(rows: FirestoreDocument[]) => void> = []
  const moved = opened(() => new Promise(done => { later.push(done) })); await tick()
  const quiet = moved.history.jump({ seconds: base - 100, nanoseconds: 0, id: 'old' })
  moved.history.latest()
  for (const done of later.splice(0)) done([])
  const result = await quiet
  assert.equal(result.focusMessageId, undefined)
})
