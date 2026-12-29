import './b384-dom-stub'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { status } from '@grpc/grpc-js'
import Database from 'better-sqlite3-multiple-ciphers'
import { SpaceNotesReader } from '../../src/main/accounts/space-notes'
import { DocumentWriteFailure, FirestoreReader, type WatchEvents } from '../../src/main/network/firestore-rpc'
import { documents, ReadFailure, type FirestoreDocument, type WireObject } from '../../src/main/network/firestore-values'
import { writeNoteChange } from '../../src/main/network/note-change-write'
import { executeNoteChange, noteChangeTable, type StoredNoteChange } from '../../src/main/storage/note-change-table'
import { readNoteEditDraft } from '../../src/main/storage/space-note-edit-drafts'
import { pendingNoteTextSave, wantNoteTextSave } from '../../src/main/storage/space-note-text-save-table'
import { noteChange, noteTrashLeft, withNoteChange, type NoteChange, type NotesState, type TrashedNote } from '../../src/shared/note-changes'
import type { SpaceNoteRow } from '../../src/shared/space-notes'

// #1148 (contracts/1148-notes-like-memo.md §4 · §7): a deleted note is among the deleted ones for thirty days, with every word that was in it.
const at = `${documents}/users/me`
type Fields = Record<string, WireObject>
// A server of its own: a commit is taken whole or not at all, with the conditions it carries.
function server(start: Record<string, Fields> = {}) {
  const docs = new Map<string, { fields: Fields; version: number }>(Object.entries(start).map(([path, fields]) => [`${at}/${path}`, { fields, version: 1 }]))
  let clock = 1
  const commits: WireObject[][] = [], hooks: { before?: () => void; lose?: boolean; refuse?: number } = {}
  const shape = (name: string): FirestoreDocument | null => { const doc = docs.get(name); return doc ? { name, fields: doc.fields, updateTime: { seconds: String(doc.version), nanos: 0 } } : null }
  const reader = {
    getDocument: async (name: string) => { if (hooks.refuse === 1) throw new ReadFailure('permission', 'PERMISSION_DENIED'); return shape(name) },
    query: async (_parent: string, query: WireObject) => {
      const wanted = JSON.parse(JSON.stringify(query)).where.fieldFilter.value.stringValue as string
      return [...docs.keys()].filter(name => name.startsWith(`${at}/spaceNotes/`) && docs.get(name)!.fields.folderId?.stringValue === wanted).slice(0, 10).map(name => shape(name)!)
    },
    commitNoteWrites: async (writes: WireObject[]) => {
      const before = hooks.before; hooks.before = undefined; before?.()
      for (const write of writes as { delete?: string; update?: { name: string }; currentDocument?: { exists?: boolean; updateTime?: { seconds: string } } }[]) {
        const doc = docs.get(write.delete ?? write.update!.name), condition = write.currentDocument
        if (condition?.exists === false && doc) throw new DocumentWriteFailure(true, status.ALREADY_EXISTS)
        if (condition?.exists === true && !doc) throw new DocumentWriteFailure(false, status.NOT_FOUND)
        if (condition?.updateTime && String(doc?.version) !== condition.updateTime.seconds) throw new DocumentWriteFailure(false, status.FAILED_PRECONDITION)
      }
      clock++; commits.push(writes)
      for (const write of writes as { delete?: string; update?: { name: string; fields: Fields }; updateTransforms?: { fieldPath: string }[] }[]) {
        if (write.delete) docs.delete(write.delete)
        else docs.set(write.update!.name, { fields: { ...write.update!.fields, ...Object.fromEntries((write.updateTransforms ?? []).map(item => [item.fieldPath, { timestampValue: { seconds: String(clock), nanos: 0 } }])) }, version: clock })
      }
      if (hooks.lose) { hooks.lose = false; throw new DocumentWriteFailure(true, status.UNAVAILABLE) }
    }
  }
  const put = (path: string, fields: Fields): void => { docs.set(`${at}/${path}`, { fields, version: ++clock }) }
  const text = (path: string): string | null => { const fields = docs.get(`${at}/${path}`)?.fields; return fields ? `${fields.title?.stringValue}|${fields.body?.stringValue}` : null }
  const all = (collection: string): string[] => [...docs.keys()].filter(name => name.startsWith(`${at}/${collection}/`)).map(name => text(name.slice(at.length + 1))!).sort()
  return { reader, commits, hooks, put, text, all, fields: (path: string) => docs.get(`${at}/${path}`)?.fields, write: (change: NoteChange) => writeNoteChange(reader as never, 'me', change, new AbortController().signal) }
}
const time = (seconds: number): WireObject => ({ timestampValue: { seconds: String(seconds), nanos: 0 } })
const note = (title: string, body: string, extra: Fields = {}): Fields => ({ title: { stringValue: title }, body: { stringValue: body }, isPinned: { booleanValue: true }, createdAt: time(5), updatedAt: time(6), ...extra })
const draft = (base: [string, string], now: [string, string]) => ({ baseVersion: '1:0', baseTitle: base[0], baseBody: base[1], title: now[0], body: now[1] })
const trash = (noteId: string, more: object = {}, folderId: string | null = null): NoteChange => ({ kind: 'trash', folderId, notes: [{ noteId, id: `new-${noteId}`, ...more }] })

test('a note goes among the deleted ones in one commit, as it was and with no field the rules do not know; twice is once', async () => {
  const me = server({ 'spaceNotes/a': note('t', 'b', { folderId: { stringValue: 'home' }, extra: { stringValue: 'x' } }) })
  await me.write(trash('a')); assert.equal(me.commits.length, 1); assert.equal(me.text('spaceNotes/a'), null)
  assert.deepEqual(me.fields('spaceNotesTrash/a'), { ...note('t', 'b', { folderId: { stringValue: 'home' } }), deletedAt: time(2) })
  await me.write(trash('a')); assert.equal(me.commits.length, 1, 'gone: nothing more to do')
})

test('its unsaved words go with it: over what they were written on, or what of mine had just arrived', async () => {
  for (const [held, sent] of [[['t', 'b'], undefined], [['t', 'half'], { title: 't', body: 'half' }], [['t', 'whole'], undefined]] as const) {
    const me = server({ 'spaceNotes/a': note(held[0], held[1]) }); await me.write(trash('a', { draft: draft(['t', 'b'], ['t', 'whole']), ...(sent ? { sent } : {}) }))
    assert.deepEqual(me.all('spaceNotesTrash'), ['t|whole']); assert.equal(me.text('spaceNotesTrash/a'), 't|whole'); assert.deepEqual(me.all('spaceNotes'), [])
  }
})

test('written elsewhere meanwhile, or gone, no word is lost and none is there twice', async () => {
  const both = server({ 'spaceNotes/a': note('t', 'theirs') }), change = trash('a', { draft: draft(['t', 'b'], ['t', 'mine']) })
  both.hooks.lose = true; await assert.rejects(both.write(change)); await both.write(change)
  assert.deepEqual(both.all('spaceNotesTrash'), ['t|mine', 't|theirs']); assert.equal(both.text('spaceNotesTrash/a'), 't|theirs')
  const gone = server({ 'spaceNotesTrash/a': note('t', 'b') }); await gone.write(change); await gone.write(change); assert.deepEqual(gone.all('spaceNotesTrash'), ['t|b', 't|mine'])
  const lost = server({ 'spaceNotes/a': note('t', 'b') }); lost.hooks.lose = true; await assert.rejects(lost.write(change)); await lost.write(change); assert.deepEqual(lost.all('spaceNotesTrash'), ['t|mine'])
  const raced = server({ 'spaceNotes/a': note('t', 'b') }); raced.hooks.before = () => raced.put('spaceNotes/a', note('t', 'just now')); await raced.write(trash('a')); assert.deepEqual(raced.all('spaceNotesTrash'), ['t|just now'])
})

test('an older copy among the deleted ones is not covered, and the lost answer of that makes no third', async () => {
  for (const more of [{}, { draft: draft(['t', 'new'], ['t', 'newer']) }]) {
    const me = server({ 'spaceNotes/a': note('t', 'new'), 'spaceNotesTrash/a': note('t', 'old') }); me.hooks.lose = true
    await assert.rejects(me.write(trash('a', more))); await me.write(trash('a', more)); assert.deepEqual(me.all('spaceNotesTrash'), ['t|' + ('draft' in more ? 'newer' : 'new'), 't|old'].sort())
  }
})

test('a folder goes with every note in it, also those this device had not read', async () => {
  const inside = { folderId: { stringValue: 'home' } }, many = Object.fromEntries(Array.from({ length: 24 }, (_, index) => [`spaceNotes/n${index}`, note(`n${index}`, 'b', inside)]))
  const me = server({ ...many, 'spaceNotes/other': note('other', 'b'), 'noteFolders/home': { name: { stringValue: '집' } } })
  await me.write({ kind: 'trash', folderId: 'home', notes: Array.from({ length: 12 }, (_, index) => ({ noteId: `n${index}`, id: `x${index}` })) })
  assert.deepEqual(me.all('spaceNotes'), ['other|b']); assert.equal(me.all('spaceNotesTrash').length, 24); assert.deepEqual(me.all('noteFolders'), [])
  assert.deepEqual(me.commits.at(-1), [{ delete: `${at}/noteFolders/home` }], 'the folder last')
})

test('back to its folder, to none where that is gone, and under a new name where its own is taken', async () => {
  const kept = note('t', 'b', { folderId: { stringValue: 'home' }, deletedAt: time(9) }), back: NoteChange = { kind: 'restore', noteId: 'a', id: 'fresh' }
  const me = server({ 'spaceNotesTrash/a': kept, 'noteFolders/home': {} }); me.hooks.lose = true; await assert.rejects(me.write(back)); await me.write(back)
  assert.deepEqual(me.fields('spaceNotes/a'), note('t', 'b', { folderId: { stringValue: 'home' } })); assert.deepEqual([me.all('spaceNotes').length, me.all('spaceNotesTrash').length], [1, 0])
  const none = server({ 'spaceNotesTrash/a': kept }); await none.write(back); assert.deepEqual(none.fields('spaceNotes/a'), note('t', 'b'))
  const taken = server({ 'spaceNotesTrash/a': kept, 'spaceNotes/a': note('t', 'newer') }); await taken.write(back); assert.equal(taken.text('spaceNotes/a'), 't|newer'); assert.equal(taken.text('spaceNotes/fresh'), 't|b'); assert.deepEqual(taken.all('spaceNotesTrash'), [])
  await me.write({ kind: 'purge', noteIds: ['a', 'b'] }); assert.equal(me.text('spaceNotes/a'), 't|b', 'only the deleted ones are deleted for good')
})

test('reading refused is a refusal, not a wait for ever', async () => {
  const me = server({ 'spaceNotes/a': note('t', 'b') }); me.hooks.refuse = 1
  await assert.rejects(me.write(trash('a')), error => error instanceof DocumentWriteFailure && error.code === status.PERMISSION_DENIED)
})

function device(): Database.Database {
  const db = new Database(':memory:')
  db.exec(`${noteChangeTable}; CREATE TABLE space_note_edit_drafts(note_id TEXT PRIMARY KEY, payload TEXT, revision TEXT NOT NULL); CREATE TABLE space_note_text_saves(id TEXT PRIMARY KEY, payload TEXT, state TEXT NOT NULL)`)
  return db
}
test('on this device: the words leave the draft with the note, and come back with it when the server refuses', () => {
  const db = device(), words = draft(['t', 'b'], ['t', 'mine'])
  db.prepare('INSERT INTO space_note_edit_drafts VALUES(?,?,?)').run('a', JSON.stringify(words), randomUUID()); wantNoteTextSave(db, 'me', 'a', words); assert.ok(pendingNoteTextSave(db, 'a'))
  const seq = executeNoteChange(db, { kind: 'note-change-add', change: noteChange({ kind: 'trash', folderId: null, notes: [{ noteId: 'a', id: 'x', draft: draft(['', ''], ['not', 'mine']) }] }) }, 'me') as number
  assert.equal(readNoteEditDraft(db, { noteId: 'a' }).draft, null); assert.equal(pendingNoteTextSave(db, 'a'), null)
  assert.deepEqual((executeNoteChange(db, { kind: 'note-changes-read' }, 'me') as StoredNoteChange[])[0]!.change, trash('a', { id: 'x', draft: words }))
  executeNoteChange(db, { kind: 'note-change-over', seq, refused: true }, 'me')
  assert.deepEqual(readNoteEditDraft(db, { noteId: 'a' }).draft, words); assert.equal(pendingNoteTextSave(db, 'a')?.draft.body, 'mine'); assert.deepEqual(executeNoteChange(db, { kind: 'note-changes-read' }, 'me'), [])
})

const row = (id: string, folderId: string | null = null): SpaceNoteRow => ({ id, version: '1:0', title: id, preview: id, updated: { seconds: 1, nanoseconds: 0, id }, created: null, pinned: false, folderId })
const deleted = (id: string, deletedAt: number | null, folderId: string | null = null): TrashedNote => ({ ...row(id, folderId), deletedAt })
const ids = (state: NotesState): string[] => [state.rows, state.folders, state.trash].map(list => list.map(item => item.id).join(' '))
test('on the screen at once: deleted, brought back and deleted for good', () => {
  const start: NotesState = { rows: [row('a', 'home'), row('b', 'home'), row('c')], folders: [{ id: 'home', name: '집', order: 0 }], trash: [deleted('old', 5, 'gone')] }
  const one = withNoteChange(start, trash('a', { draft: draft(['a', ''], ['새 이름', '새 글']) })); assert.deepEqual(ids(one), ['b c', 'home', 'a old']); assert.deepEqual([one.trash[0]!.title, one.trash[0]!.preview, one.trash[0]!.deletedAt], ['새 이름', '새 글', null])
  assert.deepEqual(ids(withNoteChange(start, { kind: 'trash', folderId: 'home', notes: [] })), ['c', '', 'a b old'])
  const back = withNoteChange(start, { kind: 'restore', noteId: 'old', id: 'x' }); assert.deepEqual(ids(back), ['a b c old', 'home', '']); assert.equal(back.rows.at(-1)!.folderId, null)
  assert.deepEqual(ids(withNoteChange({ ...start, trash: [deleted('a', 5)] }, { kind: 'restore', noteId: 'a', id: 'x' })), ['a b c', 'home', '']); assert.deepEqual(ids(withNoteChange(start, { kind: 'purge', noteIds: ['old'] })), ['a b c', 'home', ''])
})
test('brought back without a line, and the page of the deleted closed: it stands among the notes until the server has put it back', () => {
  const change = noteChange({ kind: 'restore', noteId: 'old', id: 'x', row: row('old', 'home') }, true), closed: NotesState = { rows: [row('b')], folders: [{ id: 'home', name: '집', order: 0 }], trash: [] }
  const shown = withNoteChange(closed, change); assert.deepEqual(ids(shown), ['b old', 'home', '']); assert.equal(shown.rows.at(-1)!.folderId, 'home')
  assert.equal(withNoteChange({ ...closed, rows: [row('old')] }, change).rows.length, 1, 'the server has it: once')
  assert.equal('row' in noteChange({ kind: 'restore', noteId: 'old', id: 'x', row: row('old') }), false, 'the window says only which')
  const read = readFileSync('src/main/accounts/session.ts', 'utf8'); assert.match(read, /const row = this\.spaceNotes\.trashedRow\(change\.noteId\)\s+if \(row\) change = \{ \.\.\.change, row \}/)
})
test('thirty days, counted from the server\'s time', () => {
  const day = 86_400_000; assert.deepEqual([null, 100 * day, 99 * day + 1, 99 * day, 71 * day, 70 * day + 1, 70 * day].map(from => noteTrashLeft(from, 100 * day)), [30, 30, 30, 29, 1, 1, 0])
})

test('the deleted ones are read only while their screen is open, newest first; those over thirty days are not drawn', async () => {
  const real = FirestoreReader.prototype.watch, listens: { from: string; signal: AbortSignal; events: WatchEvents }[] = []
  FirestoreReader.prototype.watch = function (target, signal, events) { listens.push({ from: (target as { query: { structuredQuery: { from: { collectionId: string }[] } } }).query.structuredQuery.from[0]!.collectionId, signal, events }); return () => {} }
  const notes = new SpaceNotesReader('me', { signal: new AbortController().signal } as never, () => true, () => {}), now = Math.floor(Date.now() / 1000)
  const doc = (id: string, ago: number) => { const name = `${at}/spaceNotesTrash/${id}`; return [name, { name, updateTime: { seconds: '1', nanos: 0 }, fields: { title: { stringValue: id }, body: { stringValue: `${id} words` }, deletedAt: time(now - ago) } }] as const }
  try {
    notes.open('one'); for (let i = 0; i < 20; i++) await Promise.resolve()
    assert.deepEqual(listens.map(item => item.from).sort(), ['noteFolders', 'spaceNotes']); assert.equal(notes.snapshot.trash, null)
    listens.find(item => item.from === 'spaceNotes')!.events.snapshot(new Map()); notes.showTrash('one', true); const open = listens.at(-1)!; assert.equal(open.from, 'spaceNotesTrash'); assert.equal(notes.snapshot.trash?.status, 'loading')
    open.events.snapshot(new Map([doc('late', 40 * 86400), doc('b', 86400), doc('a', 60)]) as never); assert.deepEqual(notes.snapshot.trash?.rows.map(item => item.id), ['a', 'b']); assert.deepEqual(notes.noteText('b'), { title: 'b', body: 'b words' })
    assert.equal(JSON.stringify(notes.snapshot).includes('b words') && !JSON.stringify(notes.snapshot.trash).includes('"body"'), true, 'a preview, not the whole text')
    notes.showTrash('one', false); assert.equal(open.signal.aborted, true); assert.equal(notes.snapshot.trash, null)
  } finally { FirestoreReader.prototype.watch = real; await notes.close() }
})
