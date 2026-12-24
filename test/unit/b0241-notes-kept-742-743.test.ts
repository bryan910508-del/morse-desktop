import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { status } from '@grpc/grpc-js'
import Database from 'better-sqlite3-multiple-ciphers'

// #742: a new note whose answer was lost was closed with «확인하고 있습니다» and never carried on; its words, and those of a box
// closed half-written, were gone, and the next note was refused. #743: what was typed while an edited note was being saved was
// not kept, and the save put the field back under the person's hands.
const read = (path: string): string => readFileSync(`src/${path}`, 'utf8')
const uid = 'me'
const tick = (): Promise<void> => new Promise(resolve => setImmediate(resolve))
const until = async (check: () => boolean): Promise<void> => { for (let i = 0; i < 400 && !check(); i++) await tick(); assert.ok(check()) }

function database(): Database.Database {
  const db = new Database(':memory:')
  const worker = read('main/storage/delivery-worker.ts')
  for (const name of ['space_note_drafts', 'space_note_creations', 'space_note_edit_drafts', 'space_note_text_saves', 'space_note_removals']) {
    const made = new RegExp(`CREATE TABLE IF NOT EXISTS ${name}\\s*\\([\\s\\S]*?\\)\\s*(?:STRICT|WITHOUT ROWID)?\\s*;`).exec(worker)
    assert.ok(made, name); db.exec(made[0])
  }
  return db
}
const auth = () => ({ signal: new AbortController().signal, authorize: async () => { throw new Error('unused') } }) as never
const doc = (id: string, title: string, body: string, seconds: number) => ({ name: `projects/talky-a38c3/databases/(default)/documents/users/${uid}/spaceNotes/${id}`,
  fields: { title: { stringValue: title }, body: { stringValue: body } }, updateTime: { seconds: String(seconds), nanos: 0 } })

async function creation(db: Database.Database, server: { get(): unknown; put(): Promise<void> }, online = { value: true }) {
  const { NoteCreation } = await import('../../src/main/accounts/space-note-creation')
  const { executeNoteCreation } = await import('../../src/main/storage/space-note-creation-table')
  const notes = new NoteCreation(uid, auth(), network => { if (network && !online.value) throw new Error('offline') },
    (async (command: never, validate: () => void) => { validate(); return executeNoteCreation(db, command, uid) }) as never, () => {},
    () => ({ getDocument: async () => server.get(), createSpaceNote: () => server.put(), close: () => {} }) as never)
  await notes.refresh(); return notes
}
async function draft(db: Database.Database, title: string, body: string) {
  const { executeNoteDraft } = await import('../../src/main/storage/space-note-drafts')
  const opened = executeNoteDraft(db, { kind: 'note-draft-open' }) as { id: string; revision: string | null }
  return executeNoteDraft(db, { kind: 'note-draft-write', request: { id: opened.id, title, body, pinned: false, expected: opened.revision, revision: randomUUID() } }) as { id: string; revision: string; title: string; body: string; pinned: boolean }
}
const open = async (db: Database.Database) => (await import('../../src/main/storage/space-note-drafts')).executeNoteDraft(db, { kind: 'note-draft-open' }) as { id: string; title: string; body: string }

test('#742: «새 노트» opens with the words left in it, and not with those of a note on its way', async () => {
  const db = database(), { executeNoteCreation } = await import('../../src/main/storage/space-note-creation-table')
  const kept = await draft(db, '장보기', '우유')
  assert.deepEqual({ ...(await open(db)), revision: undefined }, { id: kept.id, title: '장보기', body: '우유', pinned: false, revision: undefined })
  executeNoteCreation(db, { kind: 'note-creation-prepare', request: { id: randomUUID(), draftId: kept.id, draftRevision: kept.revision, title: kept.title, body: kept.body, pinned: false, ownerId: uid } }, uid)
  const next = await open(db)
  assert.notEqual(next.id, kept.id); assert.equal(next.body, '')
})

test('#742: a note whose answer was lost is looked for, and goes again under its id only when it is not there', async () => {
  const { NoteCreationFailure } = await import('../../src/main/network/space-note-creation-write')
  for (const arrived of [false, true]) {
    const db = database(), kept = await draft(db, '장보기', '우유'), online = { value: true }
    let puts = 0, looks = 0
    const notes = await creation(db, { get: () => { looks++; return arrived ? doc('n', '장보기', '우유', 5) : null }, put: async () => { if (++puts === 1) throw new NoteCreationFailure('unknown') } }, online)
    const id = randomUUID()
    await notes.prepare({ id, draftId: kept.id, draftRevision: kept.revision, title: kept.title, body: kept.body, pinned: false })
    await notes.action({ id, state: 'prepared', action: 'send' })
    assert.equal(notes.snapshot.pending?.state, 'submitted'); assert.match(notes.snapshot.message, /연결되면 자동으로/)
    online.value = false; notes.resume(); await tick(); await tick()
    assert.equal(looks, 0, 'not without a connection')
    online.value = true; notes.resume()
    await until(() => notes.snapshot.pending?.state === 'confirmed')
    assert.equal(looks, 1); assert.equal(puts, arrived ? 1 : 2)
    assert.equal((await open(db)).body, '', 'the words became the note')
    await notes.close()
  }
})

test('#742: a refused note leaves its words, and one there already is a success', async () => {
  const { NoteCreationFailure } = await import('../../src/main/network/space-note-creation-write')
  for (const [failure, there, state, body] of [[new NoteCreationFailure('refused'), false, 'rejected', '우유'], [new NoteCreationFailure('unknown', true), true, 'confirmed', '']] as const) {
    const db = database(), kept = await draft(db, '', '우유')
    const notes = await creation(db, { get: () => there ? doc('n', '', '우유', 5) : null, put: async () => { throw failure } })
    const id = randomUUID()
    await notes.prepare({ id, draftId: kept.id, draftRevision: kept.revision, title: '', body: '우유', pinned: false })
    await notes.action({ id, state: 'prepared', action: 'send' })
    assert.equal(notes.snapshot.pending?.state, state)
    await notes.action({ id, state, action: 'dismiss' })
    assert.equal((await open(db)).body, body); await notes.close()
  }
})

test('#742: what the server did not refuse is not taken as refused', async () => {
  const { writeNoteCreation, NoteCreationFailure } = await import('../../src/main/network/space-note-creation-write')
  const request = { id: randomUUID(), draftId: randomUUID(), draftRevision: randomUUID(), title: '', body: '우유', pinned: false, ownerId: uid }
  const send = (code: number, details = '') => writeNoteCreation({ commit: (_r: never, _m: never, _o: never, done: (e: unknown, r: unknown) => void) => { done({ code, details }, {}); return { cancel() {} } } } as never, {} as never, uid, request, new AbortController().signal)
  const ended = async (code: number, details?: string) => { try { await send(code, details); return null } catch (error) { assert.ok(error instanceof NoteCreationFailure); return [error.delivery, error.answered] } }
  assert.deepEqual(await ended(status.ALREADY_EXISTS), ['unknown', true])
  assert.deepEqual(await ended(status.PERMISSION_DENIED), ['refused', true])
  assert.deepEqual(await ended(status.UNAVAILABLE, 'No connection established'), ['not-sent', false])
  assert.deepEqual(await ended(status.DEADLINE_EXCEEDED), ['unknown', false])
})

async function edits(db: Database.Database) {
  const { executeNoteEditDraft } = await import('../../src/main/storage/space-note-edit-drafts'), { executeNoteTextSave } = await import('../../src/main/storage/space-note-text-save-table')
  const base = { baseVersion: '5:0', baseTitle: '메모', baseBody: '하나' }
  type Record = { revision: string; draft: { baseVersion: string; baseTitle: string; baseBody: string; title: string; body: string } | null }
  const seeded = executeNoteEditDraft(db, { kind: 'note-edit-draft-seed', target: { noteId: 'n1' }, draft: { ...base, title: '메모', body: '하나' }, revision: randomUUID() }) as unknown as Record
  const type = (over: Record, body: string) => executeNoteEditDraft(db, { kind: 'note-edit-draft-write', request: { noteId: 'n1', expected: over.revision, revision: randomUUID(), draft: { ...over.draft!, body } } }) as unknown as Record
  const now = () => executeNoteEditDraft(db, { kind: 'note-edit-draft-read', target: { noteId: 'n1' } }) as unknown as Record
  const save = async (server: { get(): unknown; put(): Promise<string> }) => {
    const { NoteTextSave } = await import('../../src/main/accounts/space-note-text-save')
    const saves = new NoteTextSave(uid, auth(), () => {}, (async (command: never, validate: () => void) => { validate(); return executeNoteTextSave(db, command, uid) }) as never, () => {},
      () => ({ getDocument: async () => server.get(), saveSpaceNoteText: () => server.put(), close: () => {} }) as never)
    await saves.refresh(); return saves
  }
  return { seeded, type, now, save }
}

test('#743: words typed while the save is on its way are written down, and stay an edit of the note as saved', async () => {
  const db = database(), { seeded, type, now, save } = await edits(db)
  const sent = type(seeded, '하나 둘'); let answer!: (version: string) => void
  const saves = await save({ get: () => null, put: () => new Promise(resolve => { answer = resolve }) }), id = randomUUID()
  await saves.prepare({ id, noteId: 'n1', draftRevision: sent.revision, draft: sent.draft! })
  const sending = saves.action({ id, state: 'prepared', action: 'send' })
  await until(() => Boolean(answer))
  type(now(), '하나 둘 셋') // Refused before.
  answer('9:0'); await sending
  assert.equal(saves.snapshot.pending?.state, 'confirmed')
  assert.deepEqual(now().draft, { baseVersion: '9:0', baseTitle: '메모', baseBody: '하나 둘', title: '메모', body: '하나 둘 셋' })
  await saves.close()
})

test('#743: a save whose answer was lost: found saved, sent again, or left in the draft when the note was changed elsewhere', async () => {
  const { NoteTextSaveFailure } = await import('../../src/main/network/space-note-text-save-write')
  for (const [there, state, puts, base] of [[doc('n1', '메모', '하나 둘', 9), 'confirmed', 1, '9:0'], [doc('n1', '메모', '하나', 5), 'confirmed', 2, '12:0'], [doc('n1', '메모', '다른 말', 9), 'rejected', 1, '5:0'], [null, 'rejected', 1, '5:0']] as const) {
    const db = database(), { seeded, type, now, save } = await edits(db), sent = type(seeded, '하나 둘'); let count = 0
    const saves = await save({ get: () => there, put: async () => { if (++count === 1) throw new NoteTextSaveFailure('unknown'); return '12:0' } }), id = randomUUID()
    await saves.prepare({ id, noteId: 'n1', draftRevision: sent.revision, draft: sent.draft! })
    await saves.action({ id, state: 'prepared', action: 'send' })
    assert.equal(saves.snapshot.pending?.state, 'submitted')
    saves.resume(); await until(() => saves.snapshot.pending?.state === state)
    assert.equal(count, puts); assert.equal(now().draft?.body, '하나 둘'); assert.equal(now().draft?.baseVersion, base)
    await saves.close()
  }
})

test('#743: the draft on this device against the note on the server', async () => {
  const { meetNote } = await import('../../src/renderer/src/notes/note-draft')
  const draft = (body: string, baseVersion = '5:0') => ({ baseVersion, baseTitle: '', baseBody: '하나', title: '', body }), note = (body: string, version: string) => ({ title: '', body, version })
  assert.equal(meetNote(note('하나', '5:0'), draft('하나'), null), 'spent')
  assert.equal(meetNote(note('다른 말', '6:0'), draft('하나'), null), 'spent', 'nothing was typed')
  assert.equal(meetNote(note('없음', '4:9'), draft('하나'), null), 'draft', 'the list has not brought the saved note yet')
  assert.equal(meetNote(note('하나', '5:0'), draft('하나 둘'), null), 'draft')
  assert.equal(meetNote(note('하나 둘', '5:1'), draft('하나 둘 셋'), { title: '', body: '하나 둘' }), 'draft', 'its own save, back before the answer')
  assert.equal(meetNote(note('다른 말', '10:0'), draft('하나 둘'), null), 'changed')
})

test('#742 · #743: both go on with the connection, the lock and a press, and the window keeps the words', () => {
  const session = read('main/accounts/session.ts')
  assert.equal(session.match(/this\.noteCreation\.resume\(\); this\.noteTextSave\.resume\(\)/g)?.length, 3)
  const box = read('renderer/src/notes/new-note-box.tsx'), editor = read('renderer/src/notes/note-editor.tsx')
  assert.match(box, /keepOnOutsideClick: true/); assert.match(box, /draftFlushers\.add\(flush\)/); assert.match(box, /window\.morse\.openNoteDraft\(accountUid\)/)
  assert.doesNotMatch(box, /runJournal/)
  assert.match(editor, /if \(dirty\.current\) \{ await writeDown\(\); return \}/)
  assert.match(editor, /queue\(async \(\) => \{\s*await writeDown\(\)\s*const value = draft\.current!/)
  assert.doesNotMatch(editor, /setLoaded\(null\)/)
  const publish = read('renderer/src/app/channel-publish.ts')
  assert.match(publish, /settleInBackground\(value\?\.noteCreation\?\.pending/); assert.match(publish, /settleInBackground\(value\?\.noteTextSave\?\.pending/)
})

// Review 12-24.
test('#742 · #743: a record not read at the start, the account connected under the lock, is read when it opens', async () => {
  const { NoteCreation } = await import('../../src/main/accounts/space-note-creation'), { executeNoteCreation } = await import('../../src/main/storage/space-note-creation-table')
  const db = database(), kept = await draft(db, '장보기', '우유'), id = randomUUID(); let locked = true, puts = 0
  executeNoteCreation(db, { kind: 'note-creation-prepare', request: { id, draftId: kept.id, draftRevision: kept.revision, title: kept.title, body: kept.body, pinned: false, ownerId: uid } }, uid)
  const notes = new NoteCreation(uid, auth(), () => { if (locked) throw new Error('locked') }, (async (command: never, validate: () => void) => { validate(); return executeNoteCreation(db, command, uid) }) as never, () => {},
    () => ({ getDocument: async () => null, createSpaceNote: async () => { puts++ }, close: () => {} }) as never)
  assert.throws(() => notes.refresh()); notes.resume(); await tick(); assert.equal(puts, 0)
  locked = false; notes.resume(); await until(() => notes.snapshot.pending?.state === 'confirmed'); assert.equal(puts, 1); await notes.close()
  for (const name of ['space-note-creation', 'space-note-text-save', 'channel-post-creation', 'channel-comment-creation'])
    assert.match(read(`main/accounts/${name}.ts`), /if \(this\.value\.status === 'ready' \|\| this\.job\) this\.(?:carry\.resume|kick)\(\); else void \(async \(\) => this\.refresh\(\)\)\(\)\.catch/, name)
})
test('#742: «새 노트» does not open with what 0.241.61 left behind, which may be a note already', async () => {
  const db = database(), insert = db.prepare('INSERT INTO space_note_drafts(id,title,body,pinned,revision) VALUES(?,?,?,?,?)')
  insert.run(randomUUID(), '벌써 만든 노트', '우유', 0, randomUUID()); assert.equal((await open(db)).body, '')
  const mine = await draft(db, '', '새로 쓴 말'); insert.run(randomUUID(), '또 남긴 것', '빵', 0, randomUUID()); assert.deepEqual([(await open(db)).id, (await open(db)).body], [mine.id, '새로 쓴 말'])
  assert.match(read('main/storage/delivery-worker.ts'), /=> column\.name === 'kept'\)\) db\.exec\('ALTER TABLE space_note_drafts ADD COLUMN kept INTEGER NOT NULL DEFAULT 0'\)/)
})
