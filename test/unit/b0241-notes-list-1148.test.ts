import './b384-dom-stub'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { SpaceNotesReader } from '../../src/main/accounts/space-notes'
import { FirestoreReader, type WatchEvents } from '../../src/main/network/firestore-rpc'
import { documents } from '../../src/main/network/firestore-values'
import type { SpaceNoteRow } from '../../src/shared/space-notes'
import { noteGroups, type NoteOrder } from '../../src/shared/space-notes-list'

// #1148 (contracts/1148-notes-like-memo.md §1 · §7-4): the notes by the time they belong to, all of them — read to the end once the list is opened, not fifty
// at a time — and how many there are said only once all are here.
const at = (text: string): number => new Date(text).getTime()
const note = (id: string, updated: number, extra: Partial<SpaceNoteRow> = {}): SpaceNoteRow => ({ id, version: '1:0', title: id, preview: '', updated: { seconds: Math.floor(updated / 1000), nanoseconds: 0, id }, created: null, pinned: false, folderId: null, ...extra })
const groups = (rows: SpaceNoteRow[], order: NoteOrder = 'updated'): [unknown, string[]][] => noteGroups(rows, order, at('2026-12-28T00:30:00'), (a, b) => a.localeCompare(b, 'ko')).map(group => [group.name, group.rows.map(row => row.id)])

test('the parts of the list, by the day it is here: pinned first and in no other part', () => {
  assert.deepEqual(groups([note('작년', at('2025-12-31T23:00:00')), note('시월', at('2026-10-02T09:00:00')), note('오늘', at('2026-12-28T00:10:00')), note('어제 밤', at('2026-12-27T23:50:00')), note('어제 새벽', at('2026-12-27T00:00:00')),
    note('이레', at('2026-12-21T00:00:00')), note('여드레', at('2026-12-20T23:59:00')), note('서른 날', at('2026-11-28T00:00:00')), note('그 앞', at('2026-11-27T23:59:00')), note('고정', at('2024-01-01T00:00:00'), { pinned: true })]),
  [['pinned', ['고정']], ['today', ['오늘']], ['yesterday', ['어제 밤', '어제 새벽']], ['week', ['이레']], ['month', ['여드레', '서른 날']], [{ month: 10 }, ['그 앞']], [{ month: 9 }, ['시월']], [{ year: 2025 }, ['작년']]])
})

test('by when they were made, and by name: one part beside the pinned, one with no name by its first words', () => {
  const made = (id: string, created: number, updated: number): SpaceNoteRow => note(id, updated, { created: { seconds: created / 1000, nanoseconds: 0, id } })
  assert.deepEqual(groups([made('a', at('2026-12-01T00:00:00'), at('2026-12-28T00:00:00')), made('b', at('2026-12-27T10:00:00'), at('2026-12-27T10:00:00'))], 'created'), [['yesterday', ['b']], ['month', ['a']]])
  assert.deepEqual(groups([note('나', 3000), note('x', 2000, { title: ' ', preview: '가나' }), note('다', 1000, { pinned: true }), note('가', 1000)], 'title'), [['pinned', ['다']], [null, ['가', 'x', '나']]])
})

const settle = async (): Promise<void> => { for (let i = 0; i < 4; i++) await new Promise(resolve => setImmediate(resolve)) }
const name = (id: string): string => `${documents}/users/me/spaceNotes/${id}`
const doc = (index: number, extra: object = {}) => ({ name: name(`n${index}`), updateTime: { seconds: String(9000 - index), nanos: 0 }, fields: { title: { stringValue: `n${index}` }, body: { stringValue: 'words' }, updatedAt: { timestampValue: { seconds: String(9000 - index), nanos: 0 } }, ...extra } })
const answer = (count: number, change: Record<number, object | null> = {}): Map<string, never> => new Map(Array.from({ length: count }, (_, index) => index).filter(index => change[index] !== null).map(index => [name(`n${index}`), doc(index, change[index] ?? {})])) as never
interface Listen { target: { query: { structuredQuery: { limit: { value: number }; startAt?: unknown } } }; signal: AbortSignal; events: WatchEvents }
async function reader(run: (notes: SpaceNotesReader, listens: Listen[]) => Promise<void> | void): Promise<void> {
  const real = FirestoreReader.prototype.watch, listens: Listen[] = []
  // The folders' own listen is b0241-note-folders-1148's.
  FirestoreReader.prototype.watch = function (target, signal, events) { if (!JSON.stringify(target).includes('noteFolders')) listens.push({ target: target as never, signal, events }); return () => {} }
  const notes = new SpaceNotesReader('me', { signal: new AbortController().signal } as never, () => true, () => {})
  try { await run(notes, listens) } finally { FirestoreReader.prototype.watch = real; await notes.close() }
}

test('up to fifty: one listen, all of them, nothing more is read', () => reader((notes, listens) => {
  notes.open('one'); listens[0]!.events.snapshot(answer(50)); assert.equal(notes.snapshot.rest, 'none'); assert.equal(notes.snapshot.rows.length, 50); assert.equal(listens.length, 1)
}))

test('more than that: the newest at once, then all in one listen that stands for the first; one taken out or pinned far down is told', () => reader((notes, listens) => {
  notes.open('one'); listens[0]!.events.snapshot(answer(51)); assert.equal(notes.snapshot.rows.length, 51); assert.equal(notes.snapshot.rest, 'loading'); assert.equal(listens.length, 2)
  assert.deepEqual([listens[1]!.target.query.structuredQuery.limit.value, listens[1]!.target.query.structuredQuery.startAt], [5000, undefined]); assert.equal(listens[0]!.signal.aborted, false)
  listens[1]!.events.snapshot(answer(320)); assert.equal(notes.snapshot.rows.length, 320); assert.equal(notes.snapshot.rest, 'none'); assert.equal(listens[0]!.signal.aborted, true)
  listens[0]!.events.snapshot(answer(51)); assert.equal(notes.snapshot.rows.length, 320, 'the first says nothing any more')
  listens[1]!.events.snapshot(answer(320, { 200: null, 300: { isPinned: { booleanValue: true } } })); assert.equal(notes.snapshot.rows.length, 319); assert.equal(notes.snapshot.rows[0]!.id, 'n300')
  notes.dismiss('one'); notes.open('two'); assert.equal(listens.length, 2, 'kept, not read again'); assert.equal(notes.snapshot.rows.length, 319)
}))

test('the chat list\'s row alone reads no more than the newest; the rest waits for the list to be opened', () => reader(async (notes, listens) => {
  const line = notes.listPreview(); await settle(); listens[0]!.events.snapshot(answer(51)); assert.equal((await line)?.line, 'n0'); assert.equal(listens.length, 1)
  notes.open('one'); assert.equal(notes.snapshot.status, 'ready'); assert.equal(notes.snapshot.rest, 'loading'); assert.equal(listens.length, 2)
}))

test('the rest refused: the newest stay, and it is asked for when the list is opened again', () => reader((notes, listens) => {
  notes.open('one'); listens[0]!.events.snapshot(answer(51)); listens[1]!.events.state('loading'); assert.equal(notes.snapshot.rows.length, 51); listens[1]!.events.state('error')
  assert.deepEqual([notes.snapshot.status, notes.snapshot.rest, notes.snapshot.rows.length, listens.length], ['ready', 'failed', 51, 2])
  notes.open('two'); assert.equal(listens.length, 3); assert.equal(notes.snapshot.rest, 'loading'); listens[2]!.events.snapshot(answer(60)); assert.equal(notes.snapshot.rows.length, 60)
}))

test('one note that cannot be read takes none of the others with it', () => reader((notes, listens) => {
  notes.open('one'); listens[0]!.events.snapshot(answer(5, { 2: { body: { integerValue: '3' } } })); assert.deepEqual(notes.snapshot.rows.map(row => row.id), ['n0', 'n1', 'n3', 'n4'])
}))

test('the list says how many once all are here, keeps its order on this device, and has words for its parts', async () => {
  const widget = readFileSync('src/renderer/src/notes/notes-widget.tsx', 'utf8')
  assert.match(widget, /snapshot\.rest === 'none' && rows\.length > 0 && <small>/); assert.match(widget, /localStorage\.setItem\(orderKey, item\)/)
  const { noteGroupName } = await import('../../src/renderer/src/app/format')
  assert.deepEqual([noteGroupName('pinned'), noteGroupName('week'), noteGroupName({ month: 10 }), noteGroupName({ year: 2025 })], ['고정됨', '지난 7일', '11월', '2025년'])
})
