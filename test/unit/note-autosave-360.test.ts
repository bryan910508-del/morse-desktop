import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import { executeNoteEditDraft } from '../../src/main/storage/space-note-edit-drafts'
import * as text from '../../src/shared/space-note-text-save'
import * as table from '../../src/main/storage/space-note-text-save-table'
import * as saves from '../../src/main/accounts/space-note-text-save'
import { NoteTextSaveFailure } from '../../src/main/network/space-note-text-save-write'
import { NoteCreationFailure } from '../../src/main/network/space-note-creation-write'
import { writeSpaceNotePin } from '../../src/main/network/space-note-pin-write'
import type { NoteEditDraft, NoteEditDraftRecord } from '../../src/shared/space-note-edit-drafts'

// Backlog #360 (contracts/360-note-autosave.md, review 12-20 15:5x): a note went to the server only by «저장»; it now goes by itself, as tdesktop's
// cloud draft does (history_widget.cpp:233-235 · :2340-2394 · :2564). Here the device's side of it: the journal and the one that settles it alone.
const me = 'me', noteId = 'note1', uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const database = (): Database.Database => { const db = new Database(':memory:')
  db.exec(`CREATE TABLE space_note_text_saves (id TEXT PRIMARY KEY, payload TEXT, state TEXT NOT NULL);
    CREATE TABLE space_note_edit_drafts (note_id TEXT PRIMARY KEY, payload TEXT, revision TEXT NOT NULL UNIQUE);
    CREATE TABLE space_note_creations (id TEXT PRIMARY KEY, payload TEXT, state TEXT NOT NULL);`); return db }
type Text = { title: string; body: string }
type Result = { outcome: string; base: { version: string; title: string; body: string } | null; noteId?: string }
interface Saves { save(noteId: string): Promise<Result>; stop(noteId: string): Promise<void>; resume(): Promise<void>; close(): Promise<void>; at(noteId: string): string; opened(noteId: string): void }
const Autosave = (saves as unknown as { NoteTextSaves?: new (...args: unknown[]) => Saves }).NoteTextSaves
const run = (table as unknown as { executeNoteTextSave(db: Database.Database, command: unknown, uid: string): unknown }).executeNoteTextSave

function desk(db = database()) {
  let rev = 100
  const server = { version: 1, title: 'a', body: 'one' as string | null }, writes: Text[] = [], made = new Map<string, Text & { version: number }>()
  const state = { online: true, write: (async () => {}) as () => Promise<void>, after: (async () => {}) as () => Promise<void>, reads: 0, readable: true, create: (async () => {}) as () => Promise<void>, created: (async () => {}) as () => Promise<void> }
  const read = (id = noteId) => executeNoteEditDraft(db, { kind: 'note-edit-draft-read', target: { noteId: id } }, me) as NoteEditDraftRecord
  const seed = () => executeNoteEditDraft(db, { kind: 'note-edit-draft-seed', target: { noteId }, revision: uuid(++rev), draft: { baseVersion: `${server.version}:0`, baseTitle: server.title, baseBody: server.body!, title: server.title, body: server.body! } } as never, me) as NoteEditDraftRecord
  // As the editor writes it: on the revision it holds, with the base it last knew.
  let held: NoteEditDraftRecord | null = null
  const type = (body: string): void => { held ??= seed(); held = executeNoteEditDraft(db, { kind: 'note-edit-draft-write', request: { noteId, expected: held.revision!, revision: uuid(++rev), draft: { ...held.draft as NoteEditDraft, body } } }, me) as NoteEditDraftRecord }
  const io = {
    online: () => state.online,
    write: async (request: { noteId: string; draft: NoteEditDraft }) => {
      await state.write()
      const other = made.get(request.noteId)
      if (other) { if (request.draft.baseVersion !== `${other.version}:0`) throw new NoteTextSaveFailure('unknown', true); made.set(request.noteId, { title: request.draft.title, body: request.draft.body, version: other.version + 1 }); return `${other.version + 1}:0` }
      if (server.body === null || request.draft.baseVersion !== `${server.version}:0`) throw new NoteTextSaveFailure('unknown', true)
      server.version++; server.title = request.draft.title; server.body = request.draft.body; writes.push({ title: server.title, body: server.body })
      const version = `${server.version}:0`; await state.after(); return version
    },
    create: async (request: { id: string; draft: NoteEditDraft }) => {
      await state.create(); assert.equal(made.has(request.id), false, 'made once'); made.set(request.id, { title: request.draft.title, body: request.draft.body, version: 50 }); await state.created()
    },
    read: async (id: string) => { state.reads++; if (!state.readable) throw new Error('offline'); if (id !== noteId) { const one = made.get(id); return one ? { version: `${one.version}:0`, title: one.title, body: one.body } : null } return server.body === null ? null : { version: `${server.version}:0`, title: server.title, body: server.body } }
  }
  const make = (): Saves => { assert.ok(Autosave, 'no autosave yet'); return new Autosave(me, async (command: unknown) => run(db, command, me), io) }
  return { db, server, writes, made, state, read, type, make, rows: () => (db.prepare('SELECT COUNT(*) AS n FROM space_note_text_saves').get() as { n: number }).n, forget: () => { held = null } }
}
const gate = () => { let open!: () => void; const shut = new Promise<void>(resolve => { open = resolve }); return { open, shut } }
const settle = () => new Promise(resolve => setTimeout(resolve, 5))

test('#360 what was typed goes, and nothing goes when nothing changed; the journal keeps no line', async () => {
  const d = desk(), notes = d.make(); assert.equal((await notes.save(noteId)).outcome, 'unchanged')
  d.type('two'); const result = await notes.save(noteId)
  assert.equal(result.outcome, 'saved'); assert.deepEqual(result.base, { version: '2:0', title: 'a', body: 'two' }); assert.deepEqual(d.writes, [{ title: 'a', body: 'two' }])
  assert.deepEqual(await notes.save(noteId), { outcome: 'unchanged', base: { version: '2:0', title: 'a', body: 'two' } }, 'what the device knows the server to hold')
  assert.equal(d.writes.length, 1); assert.equal(d.rows(), 0)
})

test('#360 typed while a save is on its way: kept on the device, and goes next on what the save made', async () => {
  const d = desk(), notes = d.make(), way = gate(); d.state.write = () => way.shut
  d.type('two'); const first = notes.save(noteId); await settle(); d.type('two three'); way.open(); assert.equal((await first).outcome, 'saved')
  assert.equal(d.read().draft!.body, 'two three'); assert.equal(d.read().draft!.baseBody, 'two'); d.type('two three four')
  assert.equal((await notes.save(noteId)).outcome, 'saved'); assert.deepEqual(d.writes.map(one => one.body), ['two', 'two three four'])
})

test('#360 an answer that was lost is settled by reading the note: it went · it did not, and goes again, once · another wrote meanwhile', async () => {
  for (const [name, setup, outcome, body] of [
    ['went', (d: ReturnType<typeof desk>) => { d.state.after = async () => { throw new NoteTextSaveFailure('unknown') } }, 'saved', 'mine'],
    ['did not', (d: ReturnType<typeof desk>) => { let n = 0; d.state.write = async () => { if (!n++) throw new NoteTextSaveFailure('unknown') } }, 'saved', 'mine'],
    ['another', (d: ReturnType<typeof desk>) => { d.state.write = async () => { d.server.version++; d.server.body = 'theirs'; throw new NoteTextSaveFailure('unknown') } }, 'changed', 'theirs']
  ] as const) {
    const d = desk(); d.type('mine'); setup(d); assert.equal((await d.make().save(noteId)).outcome, outcome, name)
    assert.equal(d.server.body, body, name); assert.ok(d.writes.length <= 1, name); assert.equal(d.read().draft!.body, 'mine', name); assert.equal(d.rows(), 0, name)
  }
})

test('#360 the text typed after a save whose answer was lost does not look like another device\'s', async () => {
  const d = desk(), notes = d.make(); d.type('two'); d.state.after = async () => { throw new NoteTextSaveFailure('unknown') }; d.state.readable = false
  assert.equal((await notes.save(noteId)).outcome, 'waiting'); assert.equal(d.rows(), 1); d.type('two three'); d.state.readable = true; d.state.after = async () => {}
  assert.equal((await notes.save(noteId)).outcome, 'saved'); assert.deepEqual(d.writes.map(one => one.body), ['two', 'two three']); assert.equal(d.rows(), 0); await notes.close()
})

test('#360 pinned on a phone while I write: only the version moved, so mine goes; a note written elsewhere is never covered', async () => {
  const pinned = desk(); pinned.type('mine'); pinned.server.version++; assert.equal((await pinned.make().save(noteId)).outcome, 'saved'); assert.equal(pinned.server.body, 'mine')
  const other = desk(); other.type('mine'); other.server.version++; other.server.body = 'theirs'; assert.equal((await other.make().save(noteId)).outcome, 'changed'); assert.equal(other.server.body, 'theirs'); assert.equal(other.read().draft!.body, 'mine')
})

// #1148 (contracts/1148-notes-like-memo.md §7-2): deleted on another device while words of mine were unsaved — they are not lost, and the note does not
// come back: they are a new one.
test('#1148 a note deleted elsewhere: my words are a new note, and what is typed on goes there', async () => {
  const d = desk(), notes = d.make(), way = gate(); d.type('mine'); d.server.body = null; d.state.create = () => way.shut
  const first = notes.save(noteId); await settle(); d.type('mine, more'); way.open(); const ended = await first, id = ended.noteId!
  assert.equal(ended.outcome, 'saved'); assert.deepEqual(ended.base, { version: '50:0', title: 'a', body: 'mine' }); assert.notEqual(id, noteId); assert.equal(d.server.body, null); assert.equal(notes.at(noteId), id)
  for (let i = 0; i < 5; i++) await settle()
  assert.deepEqual(d.made.get(id), { title: 'a', body: 'mine, more', version: 51 }, 'typed meanwhile, with nothing asking for it'); assert.equal(d.read().draft, null); assert.equal(d.read(id).draft!.baseVersion, '51:0'); assert.equal(d.rows(), 0)
  // The editor still open under the old id asks: answered from the new one, with where it is.
  const again = await notes.save(noteId); assert.deepEqual([again.outcome, again.noteId], ['unchanged', id]); assert.equal(d.made.size, 1)
  // The old one put back and opened: itself again.
  notes.opened(noteId); assert.equal(notes.at(noteId), noteId); await notes.close()
})

test('#1148 made once: its answer lost, or the app closed over it', async () => {
  const lost = desk(), notes = lost.make(); lost.type('mine'); lost.server.body = null; lost.state.created = async () => { lost.state.readable = false; throw new NoteCreationFailure('unknown') }
  assert.equal((await notes.save(noteId)).outcome, 'waiting'); assert.equal(lost.made.size, 1); assert.equal(lost.rows(), 1); await notes.close()
  lost.state.readable = true; const after = lost.make(); await after.resume(); assert.equal(lost.made.size, 1); assert.equal(lost.rows(), 0); assert.equal(lost.read([...lost.made.keys()][0]).draft!.body, 'mine'); await after.close()
})

test('#1148 nothing written is no note; one refused stays on the device; words let go with the note are not made', async () => {
  const empty = desk(); empty.server.title = ''; empty.type(' '); empty.server.body = null; assert.equal((await empty.make().save(noteId)).outcome, 'missing'); assert.equal(empty.made.size, 0); assert.equal(empty.rows(), 0)
  const refused = desk(); refused.type('mine'); refused.server.body = null; refused.state.create = async () => { throw new NoteCreationFailure('refused') }
  assert.equal((await refused.make().save(noteId)).outcome, 'failed'); assert.equal(refused.read().draft!.body, 'mine'); assert.equal(refused.rows(), 0)
  const off = desk(), notes = off.make(); off.state.online = false; off.type('mine'); await notes.save(noteId); await notes.stop(noteId); off.server.body = null; off.state.online = true; await notes.resume(); assert.equal(off.made.size, 0); await notes.close()
})

test('#1148 a pin says nothing of when the note was written', async () => {
  const sent: { writes: { updateMask: object; updateTransforms?: object[] }[] }[] = [], path = 'projects/talky-a38c3/databases/(default)/documents/users/me/spaceNotes/n1', updateTime = { seconds: '5', nanos: 0 }
  const client = { commit: (request: never, _auth: unknown, _options: unknown, done: (error: null, response: object) => void) => { sent.push(request); queueMicrotask(() => done(null, { commitTime: updateTime, writeResults: [{ updateTime, transformResults: [] }] })); return { cancel() {} } } }
  await writeSpaceNotePin(client as never, {} as never, me, { id: uuid(1), requestId: uuid(2), noteId: 'n1', version: '5:0', pinned: false, desired: true }, { name: path, updateTime, fields: {} } as never, new AbortController().signal)
  assert.deepEqual(sent[0]!.writes[0]!.updateMask, { fieldPaths: ['isPinned'] }); assert.equal(sent[0]!.writes[0]!.updateTransforms, undefined)
})

test('#360 offline it waits on the device, over a restart too, with the last text; back, it goes once', async () => {
  const d = desk(); d.state.online = false; d.type('two'); const before = d.make(); assert.equal((await before.save(noteId)).outcome, 'waiting'); d.type('two three'); await before.close()
  d.state.online = true; const after = d.make(); await after.resume(); assert.deepEqual(d.writes.map(one => one.body), ['two three']); assert.equal(d.rows(), 0); await after.resume(); assert.equal(d.writes.length, 1)
})

test('#360 refused for good: said so, the text stays; a rule that refuses is not asked for ever', async () => {
  const d = desk(); d.type('mine'); let asked = 0; d.state.write = async () => { asked++; throw new NoteTextSaveFailure('refused', true) }
  assert.equal((await d.make().save(noteId)).outcome, 'failed'); assert.ok(asked <= 3); assert.equal(d.read().draft!.body, 'mine'); assert.equal(d.rows(), 0)
})

test('#360 a thousand saves leave nothing behind, and what the version before kept is cleared', async () => {
  const d = desk(), notes = d.make()
  for (let i = 0; i < 50; i++) d.db.prepare("INSERT INTO space_note_text_saves(id,payload,state) VALUES(?,NULL,'dismissed')").run(uuid(5000 + i))
  for (let i = 0; i < 1000; i++) { d.type(`text ${i}`); assert.equal((await notes.save(noteId)).outcome, 'saved') }
  assert.equal(d.rows(), 0); assert.equal(d.writes.length, 1000)
})

test('#360 a draft with nothing unsaved gives way to what the note is now; one with something never does', async () => {
  const d = desk(), notes = d.make(); d.type('two'); await notes.save(noteId); d.server.version++; d.server.body = 'theirs'; d.forget(); d.type('theirs, and mine'); assert.equal(d.read().draft!.baseBody, 'theirs')
  assert.equal((await notes.save(noteId)).outcome, 'saved'); d.type('unsaved'); d.server.version++; d.server.body = 'again'; d.forget(); d.type('more'); assert.equal(d.read().draft!.baseBody, 'theirs, and mine', 'its first base stays')
})

test('#360 the note coming in while its editor is open', () => {
  const incoming = (text as unknown as { incomingNote(now: object, base: object, mine: object): string }).incomingNote, at = (version: string, body: string, title = 'a') => ({ version, title, body })
  assert.equal(incoming(at('2:0', 'one'), at('1:0', 'one'), at('', 'mine')), 'none', 'pinned elsewhere')
  assert.equal(incoming(at('9:999999000', 'one'), at('10:0', 'two'), at('', 'two')), 'none', 'the older one arriving after my save is no change')
  assert.equal(incoming(at('3:0', 'mine'), at('2:0', 'one'), at('', 'mine')), 'same')
  assert.equal(incoming(at('3:0', 'theirs'), at('2:0', 'one'), at('', 'one')), 'show', 'nothing of mine unsaved')
  assert.equal(incoming(at('3:0', 'theirs'), at('2:0', 'one'), at('', 'mine')), 'ask')
})

test('#360 the editor sends by itself: 14 s without typing, and at once when it is left, the window goes behind or the app quits', () => {
  const editor = readFileSync('src/renderer/src/notes/note-editor.tsx', 'utf8')
  assert.match(editor, /idleMs = 14000/); assert.match(editor, /idle\.current = setTimeout\(\(\) => \{ void commit\(\) \}, idleMs\)/)
  // A save main made by itself (back online) and what was typed since: main tells whether it was mine, the window never decides it alone.
  assert.match(editor, /if \(kind === 'ask' \|\| \(kind === 'show' && \(unsentRef\.current \|\| told\.current\)\)\) \{ void commit\(\); return \}/)
  assert.match(editor, /draftFlushers\.add\(leave\); window\.addEventListener\('blur', behind\)/); assert.match(editor, /void flush\(\)\.catch\(reason => \{.*\}\)\.then\(\(\) => commit\(\)\)/)
  assert.doesNotMatch(editor, /noteTextSave|tr\('노트를 저장했습니다\.'\)/, 'no journal in the window, no word that it was saved')
})

test('#360 no button to press: it goes by itself', () => {
  assert.doesNotMatch(readFileSync('src/renderer/src/notes/note-editor.tsx', 'utf8'), /tr\('저장'\)/)
})

test('#360 quitting right after the first letters of an edit: everything the editor asks for as it leaves is answered while closing', () => {
  // Seen in the app 12-20: the draft's beginning was refused then, so the window answered «not saved», an error box came up and the app stayed open.
  const main = readFileSync('src/main/index.ts', 'utf8')
  for (const channel of ['start-note-edit-draft', 'save-note-edit-draft', 'save-space-note-text']) {
    const from = main.indexOf(`  handle('${channel}', `), part = main.slice(from, main.indexOf("\n  handle('", from + 1)); assert.ok(from > 0, channel)
    assert.match(part, /, true\)(\n|$)/, channel)
  }
})

// Over what 0.241.64 · 65 (#743) do.
test('#360 words let go do not come back: a save on its way, or one whose answer was lost, is ended with them', async () => {
  const lost = desk(), notes = lost.make(); lost.type('two'); lost.state.write = async () => { throw new NoteTextSaveFailure('unknown') }; lost.state.readable = false
  assert.equal((await notes.save(noteId)).outcome, 'waiting'); assert.equal(lost.rows(), 1)
  await notes.stop(noteId); assert.equal(lost.rows(), 0); lost.state.write = async () => {}; lost.state.readable = true; await notes.resume(); assert.equal(lost.writes.length, 0); await notes.close()
  const going = desk(), way = gate(), saves = going.make(); going.type('two'); going.state.write = () => way.shut; going.state.online = true
  const save = saves.save(noteId); await settle(); going.state.online = false; const stopped = saves.stop(noteId); way.open(); await stopped
  assert.notEqual((await save).outcome, 'failed'); assert.equal(going.rows(), 0); await saves.close()
})

test('#360 a save under way is let end before the words are let go, so what the note is then is known', async () => {
  const d = desk(), notes = d.make(), way = gate(); d.type('two'); d.state.write = () => way.shut
  const save = notes.save(noteId); await settle(); const stopped = notes.stop(noteId); await settle(); assert.equal(d.rows(), 1); way.open()
  assert.deepEqual((await save).base, { version: '2:0', title: 'a', body: 'two' }); await stopped; assert.equal(d.rows(), 0); await notes.close()
})

test('#360 what 0.241.63 – 65 left: a save sent and not answered is settled, one only prepared goes with the words as they are now, a finished one is cleared', async () => {
  for (const [state, sent, body] of [['submitted', 'two', 'two three'], ['prepared', 'two', 'two three'], ['confirmed', 'two', 'two three'], ['rejected', 'two', 'two three']] as const) {
    const d = desk(); d.type(sent); const kept = d.read(), old = { id: uuid(7000), noteId, draftRevision: kept.revision, draft: kept.draft, ownerId: me }
    d.db.prepare('INSERT INTO space_note_text_saves(id,payload,state) VALUES(?,?,?)').run(old.id, JSON.stringify(old), state); d.type(body)
    const notes = d.make(); await notes.resume(); if (state !== 'submitted' && state !== 'prepared') await notes.save(noteId)
    assert.equal(d.server.body, body, state); assert.equal(d.rows(), 0, state); assert.equal(d.read().draft!.baseBody, body, state); await notes.close()
  }
})

test('#360 a list that has not brought the saved note yet does not take the draft back to the note before it', async () => {
  const d = desk(), notes = d.make(); d.type('two'); await notes.save(noteId); d.forget()
  const old = executeNoteEditDraft(d.db, { kind: 'note-edit-draft-seed', target: { noteId }, revision: uuid(900), draft: { baseVersion: '1:0', baseTitle: 'a', baseBody: 'one', title: 'a', body: 'one' } } as never, me) as NoteEditDraftRecord
  assert.equal(old.draft!.baseVersion, '2:0'); assert.equal(old.draft!.body, 'two'); await notes.close()
})

test('#360 one save waiting does not stand in the way of another note', async () => {
  const two = desk(); two.state.online = false; two.type('two'); const both = two.make(); await both.save(noteId)
  executeNoteEditDraft(two.db, { kind: 'note-edit-draft-seed', target: { noteId: 'note2' }, revision: uuid(901), draft: { baseVersion: '1:0', baseTitle: '', baseBody: 'x', title: '', body: 'x' } } as never, me)
  executeNoteEditDraft(two.db, { kind: 'note-edit-draft-write', request: { noteId: 'note2', expected: uuid(901), revision: uuid(902), draft: { baseVersion: '1:0', baseTitle: '', baseBody: 'x', title: '', body: 'y' } } }, me)
  assert.equal((await both.save('note2')).outcome, 'waiting'); assert.equal(two.rows(), 2); await both.close()
})

test('#360 what is typed is wanted on the server from then on: gone back to as it was, or let go, it is not', async () => {
  const d = desk(); d.type('two'); assert.equal(d.rows(), 1); d.type('two three'); assert.equal(d.rows(), 1, 'one a note'); d.type('one'); assert.equal(d.rows(), 0, 'as the server has it'); await d.make().resume(); assert.equal(d.writes.length, 0)
  d.type('two'); await d.make().resume(); assert.deepEqual(d.writes.map(one => one.body), ['two']); assert.equal(d.rows(), 0)
  d.type('mine'); const held = d.read(); executeNoteEditDraft(d.db, { kind: 'note-edit-draft-write', request: { noteId, expected: held.revision!, revision: uuid(950), draft: null } }, me); assert.equal(d.rows(), 0); await d.make().resume(); assert.equal(d.writes.length, 1)
  // One an earlier version left, never sent there: it waits until its note is opened, as before.
  const old = desk(); old.type('left long ago'); old.db.prepare('DELETE FROM space_note_text_saves').run(); await old.make().resume(); assert.equal(old.writes.length, 0); assert.equal(old.read().draft!.body, 'left long ago')
})
