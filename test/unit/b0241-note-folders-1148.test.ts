import './b384-dom-stub'
import assert from 'node:assert/strict'
import { mock, test } from 'node:test'
import { status } from '@grpc/grpc-js'
import Database from 'better-sqlite3-multiple-ciphers'
import { NoteChanges } from '../../src/main/accounts/note-changes'
import { SpaceNotesReader } from '../../src/main/accounts/space-notes'
import { DocumentWriteFailure, FirestoreReader, type WatchEvents } from '../../src/main/network/firestore-rpc'
import { documents, type WireObject } from '../../src/main/network/firestore-values'
import { writeNoteChange } from '../../src/main/network/note-change-write'
import { executeNoteChange, noteChangeTable, type NoteChangeCommand } from '../../src/main/storage/note-change-table'
import { clampFolderName, noteChange, sortFolders, withNoteChange, type NoteChange, type NotesState } from '../../src/shared/note-changes'
import { noteCreationPrepare } from '../../src/shared/space-note-creation'
import type { SpaceNoteRow } from '../../src/shared/space-notes'

// #1148 (contracts/1148-notes-like-memo.md §3 · §7): the notes' folders. Made, named and filled without a line too, in the order it was done.
const turn = (): Promise<void> => new Promise(resolve => setImmediate(resolve))
const until = async (check: () => boolean): Promise<void> => { const end = Date.now() + 5000; while (!check() && Date.now() < end) await turn(); assert.ok(check()) }
const row = (id: string, folderId: string | null = null): SpaceNoteRow => ({ id, version: '1:0', title: id, preview: '', updated: { seconds: 1, nanoseconds: 0, id }, created: null, pinned: false, folderId })
const seen = (state: NotesState): string => `${state.folders.map(folder => folder.name).join(' ')} / ${state.rows.map(item => `${item.id}:${item.folderId ?? ''}`).join(' ')}`
const make: NoteChange = { kind: 'folder-make', folder: { id: 'home', name: '집', order: 0 } }, move: NoteChange = { kind: 'move', noteId: 'n', folderId: 'home' }

function account(db: Database.Database, server: { state: NotesState }) {
  const line = { up: false, failure: new DocumentWriteFailure(true, status.UNAVAILABLE) as Error }, sent: string[] = [], refused: string[] = []
  const changes = new NoteChanges({
    store: async <T>(command: NoteChangeCommand) => executeNoteChange(db, command, 'me') as T, ready: () => true,
    write: async change => { await turn(); if (!line.up) throw line.failure; sent.push(change.kind); server.state = withNoteChange(server.state, change) },
    changed: () => {}, refused: change => { refused.push(change.kind) }
  })
  return { changes, line, sent, refused, shown: () => seen(changes.over(server.state)) }
}
const store = (): Database.Database => { const db = new Database(':memory:'); db.exec(noteChangeTable); return db }
const left = (db: Database.Database): number => (executeNoteChange(db, { kind: 'note-changes-read' }, 'me') as unknown[]).length

test('a folder made and a note put into it without a line: shown at once, after a restart too, and sent in their order', async () => {
  const db = store(), server = { state: { rows: [row('n'), row('m')], folders: [], trash: [] } as NotesState }, first = account(db, server)
  await first.changes.add(make); await first.changes.add(move); await first.changes.add({ kind: 'folder-name', folderId: 'home', name: '우리 집' })
  assert.equal(first.shown(), '우리 집 / n:home m:'); assert.equal(seen(server.state), ' / n: m:'); first.changes.close(); assert.equal(left(db), 3)
  const again = account(db, server); await again.changes.load(); assert.equal(again.shown(), '우리 집 / n:home m:')
  again.line.up = true; again.changes.retryNow(); await until(() => left(db) === 0)
  assert.deepEqual(again.sent, ['folder-make', 'move', 'folder-name']); assert.equal(seen(server.state), '우리 집 / n:home m:'); again.changes.close()
})

test('what the server refuses is taken back and told', async () => {
  const db = store(), server = { state: { rows: [row('n')], folders: [], trash: [] } as NotesState }, me = account(db, server); me.line.failure = new DocumentWriteFailure(false, status.PERMISSION_DENIED)
  await me.changes.add(make); await until(() => me.refused.length === 1); assert.equal(me.shown(), ' / n:'); assert.equal(left(db), 0); me.changes.close()
})

test('a folder renamed here and deleted elsewhere: the server\'s list is back within ten seconds, also when it says nothing more', async () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const home = { id: 'home', name: '집', order: 0 }, server: NotesState = { rows: [row('n', 'home')], folders: [home], trash: [] }, drawn: string[] = []
    // Taken as done, for there is nothing to rename; the list here has not heard of the deletion.
    const changes: NoteChanges = new NoteChanges({ store: async <T>(command: NoteChangeCommand) => (command.kind === 'note-changes-read' ? [] : 1) as T, ready: () => true, write: async () => {}, changed: () => { drawn.push(seen(changes.over(server))) }, refused: () => {} })
    await changes.add({ kind: 'folder-name', folderId: 'home', name: '우리 집' }); for (let i = 0; i < 5; i++) await turn()
    assert.deepEqual(drawn, ['우리 집 / n:home']); mock.timers.tick(9999); assert.equal(drawn.length, 1); mock.timers.tick(1); assert.equal(drawn.at(-1), '집 / n:home')
    // Its deletion heard before that: gone at once, and nothing is drawn for it later.
    await changes.add({ kind: 'folder-name', folderId: 'home', name: '셋째' }); for (let i = 0; i < 5; i++) await turn()
    server.folders = []; changes.seen(server); assert.equal(seen(changes.over(server)), ' / n:home'); const before = drawn.length; mock.timers.tick(10_000); assert.equal(drawn.length, before); changes.close()
  } finally { mock.timers.reset() }
})
test('two folders with one order, made on two devices at once, stand by their ids on every device', () => {
  const folder = (id: string, order: number) => ({ id, name: id, order }); assert.deepEqual(sortFolders([folder('b', 0), folder('a', 0), folder('B', 0), folder('z', -1)]).map(item => item.id), ['z', 'B', 'a', 'b'])
})

const sentBy = async (change: NoteChange, code?: number): Promise<WireObject[]> => {
  let sent: WireObject[] = []
  await writeNoteChange({ commitNoteWrites: async (writes: WireObject[]) => { sent = writes; if (code !== undefined) throw new DocumentWriteFailure(false, code) } } as never, 'me', change, new AbortController().signal); return sent
}
test('as the server takes them: only the fields it knows, and a note moved keeps when it was changed', async () => {
  const at = `${documents}/users/me`
  assert.deepEqual(await sentBy(make), [{ update: { name: `${at}/noteFolders/home`, fields: { name: { stringValue: '집' }, order: { integerValue: '0' } } }, currentDocument: { exists: false }, updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }] }])
  assert.deepEqual(await sentBy(move), [{ update: { name: `${at}/spaceNotes/n`, fields: { folderId: { stringValue: 'home' } } }, updateMask: { fieldPaths: ['folderId'] }, currentDocument: { exists: true } }])
  assert.deepEqual(await sentBy({ kind: 'move', noteId: 'n', folderId: null }), [{ update: { name: `${at}/spaceNotes/n`, fields: {} }, updateMask: { fieldPaths: ['folderId'] }, currentDocument: { exists: true } }], 'taken out: the field goes, it is never empty')
})
test('sent twice, or to what is gone meanwhile, it is done; a refusal is not', async () => {
  await sentBy(make, status.ALREADY_EXISTS); await sentBy(move, status.NOT_FOUND); await sentBy({ kind: 'folder-name', folderId: 'home', name: 'x' }, status.NOT_FOUND)
  for (const change of [make, move]) await assert.rejects(sentBy(change, status.PERMISSION_DENIED))
})

test('a name has something in it and at most sixty characters, counted as people see most of them', () => {
  assert.deepEqual(noteChange({ kind: 'folder-name', folderId: 'a', name: ` ${'😀'.repeat(60)} ` }), { kind: 'folder-name', folderId: 'a', name: '😀'.repeat(60) })
  for (const name of ['', '  ', 'a'.repeat(61)]) assert.throws(() => noteChange({ kind: 'folder-name', folderId: 'a', name }))
  assert.equal(clampFolderName('😀'.repeat(61)), '😀'.repeat(60)); assert.equal(clampFolderName('집\ud83d'), '집')
})
test('a note written in a folder is made in it, and a note kept from before has none', () => {
  const note = { id: crypto.randomUUID(), draftId: crypto.randomUUID(), draftRevision: crypto.randomUUID(), title: 'a', body: '', pinned: false }
  assert.equal(noteCreationPrepare({ ...note, folderId: 'home' }).folderId, 'home'); assert.equal('folderId' in noteCreationPrepare(note), false); assert.throws(() => noteCreationPrepare({ ...note, folderId: '' }))
})

test('the folders are heard once the list is opened, stand in their order, and go with the lock', async () => {
  const real = FirestoreReader.prototype.watch, listens = new Map<string, WatchEvents>()
  FirestoreReader.prototype.watch = function (target, _signal, events) { listens.set((target as { query: { structuredQuery: { from: { collectionId: string }[] } } }).query.structuredQuery.from[0]!.collectionId, events); return () => {} }
  const notes = new SpaceNotesReader('me', { signal: new AbortController().signal } as never, () => true, () => {})
  const doc = (id: string, name: string, order: number) => [`${documents}/users/me/noteFolders/${id}`, { name: `${documents}/users/me/noteFolders/${id}`, fields: { name: { stringValue: name }, order: { integerValue: String(order) } } }] as const
  try {
    void notes.listPreview().catch(() => {}); await turn(); assert.deepEqual([...listens.keys()], ['spaceNotes'])
    notes.open('one'); await turn(); assert.deepEqual([...listens.keys()], ['spaceNotes', 'noteFolders'])
    listens.get('noteFolders')!.snapshot(new Map([doc('b', '일', 1), doc('a', '집', 0), doc('c', '', 2)]) as never)
    assert.deepEqual(notes.snapshot.folders, [{ id: 'a', name: '집', order: 0 }, { id: 'b', name: '일', order: 1 }])
    notes.pause(); assert.deepEqual(notes.snapshot.folders, [])
  } finally { FirestoreReader.prototype.watch = real; await notes.close() }
})
