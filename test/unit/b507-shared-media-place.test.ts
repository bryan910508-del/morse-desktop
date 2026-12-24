import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { MessageSearch, type SearchSpace } from '../../src/main/accounts/message-search'
import { KeptSharedMedia } from '../../src/main/accounts/kept-shared-media'
import type { FirestoreReader, WatchEvents } from '../../src/main/network/firestore-rpc'
import { documents, pageSize, ReadFailure, type FirestoreDocument, type ReadDialog } from '../../src/main/network/firestore-values'
import { comparePosition, type ChatMessage, type MessagePosition } from '../../src/shared/model'
import type { SearchSnapshot, SharedMediaFilter } from '../../src/shared/search'

// #507 (user, 0.241.61): «파일» read again from nothing at every visit in a room with no files — the rows were kept (#288) but
// not how far they were read, and a tab with none had nothing to keep. tdesktop keeps the range beside the ids
// (storage_shared_media.h:271-304 over storage_sparse_ids_list.h) and answers «none» from it.
const dialog = { summary: { id: 'c1', version: '1:0', kind: 'direct', title: 'peer', participantUids: ['me', 'peer'], top: null }, cutoff: null, participantNames: {}, accountUid: 'me' } as unknown as ReadDialog
const parent = `${documents}/chats/c1`
type Row = { at: number; kind: 'image' | 'file' }
const doc = (row: Row): FirestoreDocument => ({ name: `${parent}/messages/m${row.at}`, updateTime: { seconds: '5', nanos: 0 }, fields: { at: { integerValue: String(row.at) }, kind: { stringValue: row.kind } } } as unknown as FirestoreDocument)
const at = (value: FirestoreDocument): number => Number((value.fields.at as { integerValue: string }).integerValue)
const position = (value: number): MessagePosition => ({ seconds: value, nanoseconds: 0, id: `m${value}` })
const space: SearchSpace = { parent, page: cursor => ({ cursor }) as never, position: value => position(at(value)), sender: () => '상대',
  message: value => ({ id: `m${at(value)}`, chatId: 'c1', senderId: 'peer', kind: (value.fields.kind as { stringValue: string }).stringValue, text: '', attachments: [{ index: 0, kind: 'file', name: 'a.pdf', available: true, blind: false }],
    position: position(at(value)), version: '5:0', readEligible: true, encrypted: false, system: false } as unknown as ChatMessage) }
function room(rows: Row[]) {
  const state = { rows, reads: 0, fail: null as Error | null, hold: null as Promise<void> | null, holdFrom: 1 }
  const reader = { query: async (_parent: string, page: { cursor?: MessagePosition }) => {
      state.reads++; if (state.hold && state.reads >= state.holdFrom) await state.hold; if (state.fail) throw state.fail
      return state.rows.map(doc).filter(value => !page.cursor || comparePosition(position(at(value)), page.cursor) < 0).sort((a, b) => at(b) - at(a)).slice(0, pageSize + 1) },
    watch: (target: { documents: { documents: string[] } }, _signal: AbortSignal, events: WatchEvents) => { queueMicrotask(() => {
      events.snapshot(new Map(state.rows.map(doc).filter(value => target.documents.documents.includes(value.name)).map(value => [value.name, value]))); events.state('ready') }); return () => {} } } as unknown as FirestoreReader
  const kept = new KeptSharedMedia(); let revision = 0, open: MessageSearch | null = null
  const leave = (): void => { const rows = open?.keptRows(); if (open && rows) kept.keep(open.dialog, open.sharedFilter!, rows, open.keptPlace()); open?.close(); open = null }
  // As the session opens a tab (session.ts sharedMedia · cancelSearch).
  const visit = (filter: SharedMediaFilter) => {
    leave(); const from = kept.take(dialog, filter), seen: SearchSnapshot[] = []
    const search = open = new MessageSearch('s', dialog, '', reader, value => seen.push(value), () => ++revision, filter, () => false, space, from.docs, from.place)
    return { search, seen, done: search.open() }
  }
  return { state, visit, leave }
}
const settle = () => new Promise(resolve => setImmediate(resolve))
const images = (count: number, from = 1): Row[] => Array.from({ length: count }, (_, index) => ({ at: from + index, kind: 'image' as const }))
const ids = (value: SearchSnapshot): string[] => value.hits.map(hit => hit.id)

test('#507: files → links → files in a room with no files: no spinner, and one page is read instead of five', async () => {
  const { state, visit } = room(images(1000))
  await visit('files').done; await settle()
  assert.equal(state.reads, 5)
  await visit('links').done; await settle(); state.reads = 0
  const again = visit('files'), first = again.search.snapshot
  assert.deepEqual([first.status, first.hits.length, first.hasMore, first.scanned], ['ready', 0, true, 5 * pageSize], 'what it said last, at once')
  await again.done; await settle()
  assert.equal(state.reads, 1)
  assert.ok(again.seen.every(value => value.status !== 'loading'), 'no spinner')
  // «더 보기» goes on below what was read, not from the top.
  state.reads = 0
  const more = await again.search.more()
  assert.deepEqual([state.reads, more.scanned], [5, 10 * pageSize])
})

test('#507: a small room read to its end says «none» at once', async () => {
  const { visit } = room(images(3))
  await visit('files').done; await visit('links').done
  const again = visit('files')
  assert.deepEqual([again.search.snapshot.status, again.search.snapshot.hasMore], ['ready', false])
  await again.done
  assert.deepEqual([again.search.snapshot.hasMore, again.search.snapshot.scanned], [false, 3])
})

test('#507: a file that came meanwhile is on top, one deleted meanwhile is gone, the older ones stay', async () => {
  const { state, visit, leave } = room([{ at: 1, kind: 'file' }, ...images(200, 2), { at: 300, kind: 'file' }])
  await visit('files').done; await settle(); leave()
  state.rows = [...state.rows.filter(row => row.at !== 300), { at: 400, kind: 'file' }]; state.reads = 0
  const again = visit('files')
  assert.deepEqual(ids(again.search.snapshot), ['m300', 'm1'])
  await again.done; await settle()
  assert.deepEqual([ids(again.search.snapshot), state.reads], [['m400', 'm1'], 1])
})

test('#507: more new messages than one page are read down to the place read before, and no further than five pages', async () => {
  const { state, visit, leave } = room([{ at: 1, kind: 'file' }, ...images(20, 2)])
  await visit('files').done; leave()
  state.rows.push(...images(pageSize * 2, 100), { at: 1000, kind: 'file' }); state.reads = 0
  let again = visit('files'); await again.done; await settle()
  assert.deepEqual([ids(again.search.snapshot), state.reads], [['m1000', 'm1'], 3]); leave()
  state.rows.push(...images(pageSize * 6, 2000)); state.reads = 0
  again = visit('files'); await again.done; await settle()
  assert.deepEqual([state.reads, again.search.snapshot.hasMore], [5, true], 'the rest is «더 보기»')
  const more = await again.search.more()
  assert.deepEqual([ids(more), more.hasMore], [['m1000', 'm1'], false])
})

test('#507: a scan left half-way goes on from its place', async () => {
  const { state, visit, leave } = room(images(1000)); let go = (): void => {}
  state.hold = new Promise(resolve => { go = resolve }); state.holdFrom = 4
  const opened = visit('files'); while (state.reads < 4) await settle()
  leave(); state.hold = null; go(); await opened.done
  state.reads = 0
  const again = visit('files'); assert.equal(again.search.snapshot.status, 'loading')
  await again.done; await settle()
  assert.deepEqual([again.search.snapshot.scanned, state.reads], [5 * pageSize, 3], 'the newest page, then the two left of five')
})

test('#507: a room that was empty and has filled since goes on below its first page', async () => {
  const { state, visit, leave } = room([])
  await visit('files').done; leave(); state.rows = [{ at: 1, kind: 'file' }, ...images(200, 2)]; state.reads = 0
  const again = visit('files'); await again.done; await settle()
  assert.deepEqual([state.reads, again.search.snapshot.hasMore], [1, true])
  assert.deepEqual(ids(await again.search.more()), ['m1'])
})

test('#507: with the line gone the tab keeps what it shows; a refusal still empties it', async () => {
  const { state, visit, leave } = room([{ at: 1, kind: 'file' }])
  await visit('files').done; await settle(); leave(); state.fail = new ReadFailure('network')
  let again = visit('files'); await again.done; await settle()
  assert.deepEqual([again.search.snapshot.status, ids(again.search.snapshot)], ['ready', ['m1']]); leave()
  state.fail = new ReadFailure('permission')
  again = visit('files'); await again.done
  assert.deepEqual([again.search.snapshot.status, ids(again.search.snapshot)], ['error', []])
})

test('#507: 160 rows kept and a new one: the newest is drawn, the oldest gives way', async () => {
  const { state, visit, leave } = room(Array.from({ length: 200 }, (_, index) => ({ at: index + 1, kind: 'file' as const })))
  await visit('files').done; leave(); state.rows.push({ at: 500, kind: 'file' })
  const again = visit('files'); await again.done; await settle()
  assert.deepEqual([again.search.snapshot.hits.length, ids(again.search.snapshot)[0], again.search.snapshot.limited], [160, 'm500', true])
})

test('#507: the session keeps the place with the rows and answers at once when either is there', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /this\.keptSharedMedia\.keep\(old\.dialog, filter, rows, old\.keptPlace\(\)\)/)
  assert.match(session, /const read = search\.open\(\)\n\s+return kept\.docs\.length \|\| kept\.place \? Promise\.resolve\(search\.snapshot\) : read/)
})
