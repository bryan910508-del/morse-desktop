import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { mock, test } from 'node:test'
import * as React from 'react'
import Database from 'better-sqlite3-multiple-ciphers'
import './b384-dom-stub'
import { mounted, settle } from './mounted'
import { NoteCreation } from '../../src/main/accounts/space-note-creation'
import { NoteTextSaveFailure } from '../../src/main/network/space-note-text-save-write'
import { NoteCreationFailure } from '../../src/main/network/space-note-creation-write'
import { executeNoteCreation } from '../../src/main/storage/space-note-creation-table'
import { executeNoteDraft } from '../../src/main/storage/space-note-drafts'
import { executeNoteEditDraft } from '../../src/main/storage/space-note-edit-drafts'
import { executeNoteTextSave } from '../../src/main/storage/space-note-text-save-table'
import { NoteTextSaves } from '../../src/main/accounts/space-note-text-save'
import type { NoteEditDraft, NoteEditDraftRecord } from '../../src/shared/space-note-edit-drafts'
import type { NoteDraftRecord } from '../../src/shared/space-note-drafts'
import { draftFlushers } from '../../src/renderer/src/app/drafts'
import { desktop } from '../../src/renderer/src/app/store'
import { controller, ui } from '../../src/renderer/src/app/ui'
import { isNewNote, NewNote, openNewNote } from '../../src/renderer/src/notes/new-note'
import { NoteField } from '../../src/renderer/src/notes/note-field'

// #1148 (user 12-28: «아이폰 노트랑 최대한 비슷하게»): a new note is written on the page, and is a note once it is left or rests; over the real store and the real
// sending of a new note (#742). The server is the test's.
const uid = 'me', behind = new Set<() => void>()
Object.assign(globalThis.window, { addEventListener: (kind: string, listen: () => void) => { if (kind === 'blur') behind.add(listen) }, removeEventListener: (kind: string, listen: () => void) => { if (kind === 'blur') behind.delete(listen) } })
const pause = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms))
const until = async (check: () => boolean, what: string): Promise<void> => { for (const end = Date.now() + 3000; !check();) { assert.ok(Date.now() < end, what); await pause(5) } }
let revision = 0
async function world(folders: { id: string; name: string; order: number }[] = []) {
  const db = new Database(':memory:'), worker = readFileSync('src/main/storage/delivery-worker.ts', 'utf8')
  for (const name of ['space_note_drafts', 'space_note_creations', 'space_note_edit_drafts', 'space_note_text_saves']) db.exec(new RegExp(`CREATE TABLE IF NOT EXISTS ${name}\\s*\\([\\s\\S]*?\\)\\s*(?:STRICT|WITHOUT ROWID)?\\s*;`).exec(worker)![0])
  if (!/\bkept\b/.test(String((db.prepare("SELECT sql FROM sqlite_master WHERE name='space_note_drafts'").get() as { sql: string }).sql))) db.exec('ALTER TABLE space_note_drafts ADD COLUMN kept INTEGER NOT NULL DEFAULT 0')
  const server = { online: true, locked: false, link: 'ready', refuse: false, listed: true, made: [] as { id: string; title: string; body: string; folderId?: string; version?: number }[], before: async (): Promise<void> => {} }
  const publish = (): void => { desktop.replace({ revision: ++revision, activeAccountUid: uid, link: server.link, appLock: { locked: server.locked }, dialogs: [], contacts: { items: [] }, preferences: {}, channelOperations: [], noteCreation: notes.snapshot,
    spaceNotes: { status: 'ready', requestId: 'r', rows: server.listed ? server.made.map(note => ({ id: note.id })) : [], folders, trash: [], rest: 'none', selected: null } } as never) }
  const notes: NoteCreation = new NoteCreation(uid, { signal: new AbortController().signal } as never, network => { if (server.locked || (network && !server.online)) throw new Error('offline') },
    (async (command: never, validate: () => void) => { validate(); return executeNoteCreation(db, command, uid) }) as never, () => { if (ready) publish() },
    () => ({ getDocument: async (path: string) => server.made.find(note => path.endsWith(note.id)) ?? null, close() {}, createSpaceNote: async (_uid: string, note: never) => { await server.before(); if (server.refuse) throw new NoteCreationFailure('refused'); server.made.push(note) } }) as never, noteId => { void saves.save(noteId).catch(() => {}) })
  // The server's side of a note's own save (#360): onto the version it names, or not at all.
  const saves: NoteTextSaves = new NoteTextSaves(uid, (async (command: never) => executeNoteTextSave(db, command, uid)) as never, { online: () => server.online,
    write: async (request: { noteId: string; draft: NoteEditDraft }) => { const note = server.made.find(each => each.id === request.noteId); if (!note || request.draft.baseVersion !== `9:${(note.version ?? 0) * 1000}`) throw new NoteTextSaveFailure('unknown', true)
      Object.assign(note, { title: request.draft.title, body: request.draft.body, version: (note.version ?? 0) + 1 }); return `9:${note.version! * 1000}` },
    read: async (id: string) => { if (!server.online) throw new Error('offline'); const note = server.made.find(each => each.id === id); return note ? { version: `9:${(note.version ?? 0) * 1000}`, title: note.title, body: note.body } : null },
    create: async (request: { id: string; draft: NoteEditDraft }) => { server.made.push({ id: request.id, title: request.draft.title, body: request.draft.body }) } } as never)
  let ready = false; ready = true; await notes.refresh(); publish()
  const toasts: string[] = []; (controller as unknown as { toast(text: string): void }).toast = text => { if (text) toasts.push(text) }
  Object.assign(globalThis.window, { morse: {
    openNoteDraft: async () => executeNoteDraft(db, { kind: 'note-draft-open' }), readNoteDraft: async (_uid: string, target: { id: string }) => executeNoteDraft(db, { kind: 'note-draft-read', target }),
    saveNoteDraft: async (_uid: string, request: never) => executeNoteDraft(db, { kind: 'note-draft-write', request }),
    carryNewNote: async (_uid: string, request: never) => executeNoteEditDraft(db, { kind: 'note-edit-draft-carry', request, revision: randomUUID() }, uid), saveSpaceNoteText: (_uid: string, noteId: string) => saves.save(noteId),
    refreshNoteCreation: () => notes.refresh(), prepareNoteCreation: (_uid: string, request: never) => notes.prepare(request), noteCreationAction: (_uid: string, action: never) => notes.action(action)
  } })
  const kept = () => { const { title, body } = executeNoteDraft(db, { kind: 'note-draft-open' }) as NoteDraftRecord; return `${title}|${body}` }
  const unsent = (noteId: string) => { const { draft } = executeNoteEditDraft(db, { kind: 'note-edit-draft-read', target: { noteId } }, uid) as NoteEditDraftRecord; return draft && `${draft.title}|${draft.body}` }
  const open = async (again?: string) => {
    if (again) assert.equal(ui().noteId, again); else openNewNote()
    const pageId = ui().noteId!, page = mounted(React.createElement(NewNote, { accountUid: uid, pageId, oneColumn: false, leftmost: false }), true)
    await until(() => page.all.some(each => each.type === NoteField), 'the page opens'); await settle()
    const title = () => page.all.find(each => each.props.className === 'note-editor-title')!, field = () => page.all.find(each => each.type === NoteField)!
    return { page, pageId, words: () => `${title().props.value}|${field().props.text}`, name: (value: string) => { (title().props.onChange as (event: unknown) => void)({ target: { value } }) }, write: (value: string) => { (field().props.onChange as (text: string, now: boolean) => void)(value, false) },
      save: () => { (page.all.find(each => each.type === 'section')!.props.onKeyDown as (event: unknown) => void)({ metaKey: true, key: 's', code: 'KeyS', preventDefault() {} }) }, empty: title }
  }
  return { db, server, notes, saves, publish, toasts, kept, unsent, open, end: async () => { await settle(); await notes.close(); await saves.close(); db.close() } }
}
const ids = (w: Awaited<ReturnType<typeof world>>): Set<string> => new Set((w.db.prepare('SELECT id FROM space_note_creations').all() as { id: string }[]).map(row => row.id))
const wrote = (w: Awaited<ReturnType<typeof world>>): string[] => w.server.made.map(note => `${note.title}|${note.body}`)

test('a new note is a page with an empty title, and is made when it is left; one with no words is none', async () => {
  const w = await world([{ id: 'home', name: '집', order: 0 }]), one = await w.open()
  assert.ok(isNewNote(one.pageId)); assert.equal(one.words(), '|'); assert.equal(one.empty().props.placeholder, '제목')
  one.page.end(); await settle(); assert.deepEqual(wrote(w), [])
  const two = await w.open(); two.name('장보기'); two.write('- [ ] 우유'); controller.openNote(null); two.page.end()
  await until(() => w.server.made.length === 1, 'made'); await settle()
  assert.deepEqual(wrote(w), ['장보기|- [ ] 우유']); assert.equal(w.kept(), '|'); assert.deepEqual(w.toasts, []); assert.equal(ui().noteId, null); await w.end()
})

test('the next new page is empty, also when it is opened from the last one', async () => {
  const w = await world(), one = await w.open(); one.write('첫째')
  openNewNote(); one.page.end(); const two = await w.open()
  assert.equal(two.words(), '|'); two.write('둘째'); controller.openNote(null); two.page.end(); await until(() => w.server.made.length === 2, 'both made')
  assert.deepEqual(wrote(w), ['|첫째', '|둘째']); await w.end()
})

test('⌘S makes it and the page goes on as that note, with what was typed meanwhile', async () => {
  const w = await world(), one = await w.open(); let go = (): void => {}
  w.server.before = () => new Promise(resolve => { go = resolve }); one.write('우유'); one.save(); await settle()
  one.write('우유 둘'); await pause(450); one.save(); go(); await until(() => !isNewNote(ui().noteId ?? '+'), 'it is that note')
  assert.equal(ui().noteId, w.server.made[0]!.id); await until(() => wrote(w)[0] === '|우유 둘', 'what was typed since is in it')
  one.page.end(); await settle(); assert.equal(w.kept(), '|', 'nothing is left for the next new note'); assert.equal(w.server.made.length, 1, 'made once'); await w.end()
})

test('left while it is being made, with words typed since: they are in that note, and in no other', async () => {
  const w = await world(), one = await w.open(); let go = (): void => {}
  w.server.before = () => new Promise(resolve => { go = resolve }); one.write('우유'); one.save(); await settle()
  one.write('우유 둘'); controller.openNote(null); one.page.end(); await settle(); assert.equal(w.unsent([...ids(w)][0]!), '|우유 둘', 'written down as it is left')
  go(); await until(() => wrote(w)[0] === '|우유 둘', 'in the note'); await settle(); assert.equal(w.server.made.length, 1); assert.equal(w.kept(), '|'); await w.end()
})

test('without a line the words stay on the page, and go when it is left and the line is back', async () => {
  const w = await world(), one = await w.open(); w.server.online = false; w.server.link = 'waiting-network'; w.publish()
  one.write('우유'); for (const each of [...behind]) each(); await pause(450); assert.equal(w.notes.snapshot.pending, null); assert.equal(w.kept(), '|우유')
  controller.openNote(null); one.page.end(); await until(() => w.notes.snapshot.pending?.state === 'prepared', 'on its way'); assert.equal(w.toasts.length, 1)
  // Another meanwhile waits in its page: said once, and there when a new note is opened.
  const two = await w.open(); assert.equal(two.words(), '|'); two.write('빵'); controller.openNote(null); two.page.end(); await until(() => w.toasts.length === 2, 'said'); assert.match(w.toasts[1]!, /«새 노트»에 남아 있어요/); assert.equal(w.kept(), '|빵')
  w.server.online = true; w.server.link = 'ready'; w.notes.resume(); await until(() => w.server.made.length === 1, 'made')
  const three = await w.open(); assert.equal(three.words(), '|빵'); await until(() => w.notes.snapshot.pending === null, 'settled'); controller.openNote(null); three.page.end(); await until(() => w.server.made.length === 2, 'the other too'); await w.end()
})

test('one the server refuses keeps its words, said once', async () => {
  const w = await world(), one = await w.open(); w.server.refuse = true; one.write('우유'); one.save(); await until(() => w.toasts.length > 0, 'said'); await settle()
  assert.equal(one.words(), '|우유'); assert.equal(w.toasts.length, 1); controller.openNote(null); w.server.refuse = false; one.page.end(); await until(() => w.server.made.length === 1, 'made later'); assert.equal(w.kept(), '|'); await w.end()
})

test('quitting makes it, and a folder that is gone is none', async () => {
  const { showNotesPlace } = await import('../../src/renderer/src/notes/note-folders'), w = await world([{ id: 'home', name: '집', order: 0 }])
  showNotesPlace(uid, { folderId: 'home' }); const one = await w.open(); one.write('집에서'); await Promise.all([...draftFlushers].map(flush => flush())); assert.equal(w.server.made[0]?.folderId, 'home'); controller.openNote(null); one.page.end(); await settle()
  showNotesPlace(uid, { folderId: 'gone' }); const two = await w.open(); two.write('어디'); controller.openNote(null); two.page.end(); await until(() => w.server.made.length === 2, 'made'); assert.equal(w.server.made[1]!.folderId, undefined); showNotesPlace(uid, {}); await w.end()
})

test('nothing typed for fourteen seconds makes it too', async () => {
  const w = await world(), one = await w.open(); mock.timers.enable({ apis: ['setTimeout'] })
  try { one.write('우유'); mock.timers.tick(13_000); await settle(); assert.equal(w.server.made.length, 0); mock.timers.tick(1_001); await settle(); await settle() } finally { mock.timers.reset() }
  await until(() => w.server.made.length === 1, 'made'); controller.openNote(null); one.page.end(); await w.end()
})

test('the screen locked over a new note being written: nothing is said of it, and the page opens again with its words', async () => {
  const w = await world(), one = await w.open(); one.name('장보기'); one.write('우유') // Locked before the words were written down.
  w.server.locked = true; w.notes.pause(); w.publish(); one.page.end(); await pause(500)
  assert.deepEqual(w.toasts, [], 'no word of a failure over the lock'); assert.equal(w.kept(), '장보기|우유'); assert.deepEqual(wrote(w), [])
  w.server.locked = false; w.publish(); w.notes.resume(); const two = await w.open(one.pageId)
  assert.equal(two.words(), '장보기|우유'); two.write('우유 둘'); controller.openNote(null); two.page.end()
  await until(() => w.server.made.length === 1, 'made'); await settle(); assert.deepEqual(wrote(w), ['장보기|우유 둘']); assert.equal(w.kept(), '|'); await w.end()
})

// Review 12-28 08:44 ①: what was written on after the first save stood in the new page's draft alone, and the next new page made a second, nearly equal note of it.
test('without a line, ⌘S, written on, another note opened: one note has it all', async () => {
  const w = await world(), one = await w.open(); w.server.online = false; w.server.link = 'waiting-network'; w.publish()
  one.write('우유'); one.save(); await until(() => w.notes.snapshot.pending?.state === 'prepared', 'on its way'); await settle(); const id = w.notes.snapshot.pending!.id
  one.write('우유 둘'); await pause(450); one.write('우유 둘 셋'); controller.openNote('other'); one.page.end(); await settle()
  assert.equal(w.unsent(id), '|우유 둘 셋', 'on this device, as that note\'s'); assert.equal(w.kept(), '|', 'and not the next new note\'s')
  assert.equal((await w.saves.save(id)).outcome, 'waiting'); assert.deepEqual(wrote(w), [], 'it does not become a note before its own')
  w.server.online = true; w.server.link = 'ready'; w.publish(); w.notes.resume(); await until(() => wrote(w)[0] === '|우유 둘 셋', 'whole'); await settle()
  const two = await w.open(); assert.equal(two.words(), '|'); controller.openNote(null); two.page.end(); await settle(); assert.equal(w.server.made.length, 1); await w.end()
})

test('left within a moment of the last letter, the note made and not listed yet: it is in that note', async () => {
  const w = await world(), one = await w.open(); w.server.listed = false; one.write('우유'); one.save(); await until(() => w.server.made.length === 1 && w.notes.snapshot.pending === null, 'made'); await settle()
  one.write('우유 둘'); controller.openNote('other'); one.page.end(); await until(() => wrote(w)[0] === '|우유 둘', 'in the note')
  await settle(); assert.equal(w.server.made.length, 1); assert.equal(w.kept(), '|'); await w.end()
})

test('another note pressed as the page goes on as its note, or the app ends then: the words are on the device before it goes', async () => {
  const w = await world(), one = await w.open(); w.server.listed = false; one.write('우유'); one.save(); await until(() => w.notes.snapshot.pending === null && w.server.made.length === 1, 'made'); await settle()
  const id = w.server.made[0]!.id, seen: (string | null)[] = [], openNote = controller.openNote.bind(controller); w.saves.save = async () => ({ outcome: 'waiting', base: null })
  one.write('우유 둘'); (controller as unknown as { openNote(noteId: string | null): void }).openNote = noteId => { if (noteId === id) seen.push(w.unsent(id)); openNote(noteId) }
  try { w.server.listed = true; w.publish(); await until(() => ui().noteId === id, 'it goes on there') } finally { (controller as unknown as { openNote: unknown }).openNote = openNote }
  assert.deepEqual(seen, ['|우유 둘']); controller.openNote('other'); one.page.end(); await settle(); assert.equal(w.unsent(id), '|우유 둘'); assert.equal(w.kept(), '|'); await w.end()
})

test('refused with words written on: they are the new note\'s again, whole, once', async () => {
  const w = await world(), one = await w.open(); let go = (): void => {}
  w.server.before = () => new Promise(resolve => { go = resolve }); w.server.refuse = true; one.write('우유'); one.save(); await settle(); one.write('우유 둘'); await pause(450); const [id] = [...ids(w)]
  assert.equal(w.unsent(id!), '|우유 둘'); controller.openNote(null); one.page.end(); go(); await until(() => w.kept() === '|우유 둘', 'back'); assert.equal(w.unsent(id!), null); await settle()
  assert.deepEqual(wrote(w), []); assert.equal((w.db.prepare('SELECT COUNT(*) AS n FROM space_note_text_saves').get() as { n: number }).n, 0); w.server.before = async () => {}; w.server.refuse = false; await w.end()
})
