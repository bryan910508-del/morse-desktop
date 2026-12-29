import './b384-dom-stub'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { afterEach, test } from 'node:test'
import { status } from '@grpc/grpc-js'
import { SpaceNotesReader } from '../../src/main/accounts/space-notes'
import { DocumentWriteFailure, FirestoreReader, type WatchEvents } from '../../src/main/network/firestore-rpc'
import { documents, type FirestoreDocument, type WireObject } from '../../src/main/network/firestore-values'
import { writeNoteChange } from '../../src/main/network/note-change-write'
import { noteChange, withNoteChange, type NoteChange, type NotesState, type NoteToTrash } from '../../src/shared/note-changes'
import type { SpaceNoteRow } from '../../src/shared/space-notes'
import { tr } from '../../src/shared/i18n'
import { desktop } from '../../src/renderer/src/app/store'
import { controller } from '../../src/renderer/src/app/ui'
import { moveNoteRow } from '../../src/renderer/src/notes/note-actions'
import { trashNotes } from '../../src/renderer/src/notes/note-changes'

// #1148 behind note_shelf (review 12-28 08:28): before the server's rules know the folders and the deleted notes neither is shown, and a note is asked about and
// deleted at once, as before.
const at = `${documents}/users/me`, note = (title: string, body: string, more: Record<string, WireObject> = {}): Record<string, WireObject> => ({ title: { stringValue: title }, body: { stringValue: body }, isPinned: { booleanValue: false }, updatedAt: { timestampValue: { seconds: '6', nanos: 0 } }, createdAt: { timestampValue: { seconds: '5', nanos: 0 } }, ...more })
// The rules of today: only the notes themselves may be read or written.
function today(fields: Record<string, WireObject> | null) {
  let doc = fields, version = 1, lose = false; const asked: string[] = [], commits: WireObject[][] = [], refused = (name: string): void => { if (!name.startsWith(`${at}/spaceNotes/`)) throw new DocumentWriteFailure(false, status.PERMISSION_DENIED) }
  const reader = {
    getDocument: async (name: string) => { asked.push(name); refused(name); return doc ? { name, fields: doc, updateTime: { seconds: String(version), nanos: 0 } } as unknown as FirestoreDocument : null }, query: async () => { throw new Error('asked for a folder') },
    commitNoteWrites: async (writes: { delete: string; currentDocument: { updateTime: { seconds: string } } }[]) => { for (const write of writes) refused(write.delete); commits.push(writes as never)
      if (!doc || writes[0]!.currentDocument.updateTime.seconds !== String(version)) throw new DocumentWriteFailure(false, status.FAILED_PRECONDITION)
      doc = null; if (lose) { lose = false; throw new DocumentWriteFailure(true, status.UNAVAILABLE) } }
  }
  return { commits, there: () => doc !== null, put: (next: Record<string, WireObject>) => { doc = next; version++ }, loseNext: () => { lose = true },
    erase: (more: Partial<NoteToTrash>) => writeNoteChange(reader as never, 'me', { kind: 'trash', folderId: null, gone: true, notes: [{ noteId: 'n', id: 'x', ...more }] }, new AbortController().signal) }
}

test('deleted for good in one write, with nothing else asked of the server; sent twice it is done once', async () => {
  const one = today(note('t', 'b', { folderId: { stringValue: 'home' } })); one.loseNext(); await assert.rejects(one.erase({ seen: { title: 't', body: 'b' } })); await one.erase({ seen: { title: 't', body: 'b' } })
  assert.deepEqual([one.there(), one.commits.length], [false, 1])
})

test('words written elsewhere since are not deleted; a pin meanwhile, or my own words arriving, do not stop it', async () => {
  const other = today(note('t', 'theirs')); await assert.rejects(other.erase({ seen: { title: 't', body: 'b' } }), error => error instanceof DocumentWriteFailure && !error.uncertain); assert.equal(other.there(), true)
  const pinned = today(note('t', 'b')); pinned.put(note('t', 'b', { isPinned: { booleanValue: true } })); await pinned.erase({ seen: { title: 't', body: 'b' } }); assert.equal(pinned.there(), false)
  const draft = { baseVersion: '1:0', baseTitle: 't', baseBody: 'b', title: 't', body: 'mine' }
  const mine = today(note('t', 'mine')); await mine.erase({ seen: { title: 't', body: 'b' }, draft }); assert.equal(mine.there(), false)
  const sent = today(note('t', 'half')); await sent.erase({ seen: { title: 't', body: 'b' }, draft, sent: { title: 't', body: 'half' } }); assert.equal(sent.there(), false)
})

const row = (id: string, folderId: string | null = null): SpaceNoteRow => ({ id, version: '1:0', title: id, preview: id, updated: { seconds: 1, nanoseconds: 0, id }, created: null, pinned: false, folderId })
test('on the screen it is gone and not among the deleted ones; kept on this device it is read as it was', () => {
  const start: NotesState = { rows: [row('a', 'home'), row('b')], folders: [], trash: [] }, change: NoteChange = { kind: 'trash', folderId: null, gone: true, notes: [{ noteId: 'a', id: 'x', seen: { title: 'a', body: 'b' } }] }
  const next = withNoteChange(start, change); assert.deepEqual([next.rows.map(item => item.id), next.trash], [['b'], []]); assert.deepEqual(noteChange(JSON.parse(JSON.stringify(change)), true), change)
  assert.equal('gone' in noteChange({ kind: 'trash', folderId: null, notes: [] }), false)
})

const turn = async (): Promise<void> => { for (let i = 0; i < 20; i++) await Promise.resolve() }
test('off: no folder is asked for, and a note that is in one is among all of them; on, and off again', async () => {
  const real = FirestoreReader.prototype.watch, listens = new Map<string, { events: WatchEvents; signal: AbortSignal }>(); let on = false
  FirestoreReader.prototype.watch = function (target, signal, events) { listens.set((target as { query: { structuredQuery: { from: { collectionId: string }[] } } }).query.structuredQuery.from[0]!.collectionId, { events, signal }); return () => {} }
  const notes = new SpaceNotesReader('me', { signal: new AbortController().signal } as never, () => true, () => {}, undefined, async () => on)
  const rows = new Map([[`${at}/spaceNotes/n`, { name: `${at}/spaceNotes/n`, updateTime: { seconds: '6', nanos: 0 }, fields: note('t', 'b', { folderId: { stringValue: 'home' } }) }]]) as never
  const folder = new Map([[`${at}/noteFolders/home`, { name: `${at}/noteFolders/home`, fields: { name: { stringValue: '집' }, order: { integerValue: '0' } } }]]) as never
  const seen = (): unknown[] => [notes.snapshot.shelf, notes.snapshot.rows.map(item => item.id), notes.snapshot.folders.map(item => item.id), notes.snapshot.trash === null]
  try {
    notes.open('one'); await turn(); listens.get('spaceNotes')!.events.snapshot(rows); assert.deepEqual([...listens.keys()], ['spaceNotes'])
    notes.showTrash('one', true); assert.deepEqual([...listens.keys()], ['spaceNotes']); assert.deepEqual(seen(), [false, ['n'], [], true])
    on = true; notes.open('two'); await turn(); listens.get('noteFolders')!.events.snapshot(folder); notes.showTrash('two', true); assert.deepEqual(seen(), [true, ['n'], ['home'], false])
    on = false; notes.open('three'); await turn(); assert.deepEqual(seen(), [false, ['n'], [], true]); assert.deepEqual([listens.get('noteFolders')!.signal.aborted, listens.get('spaceNotesTrash')!.signal.aborted], [true, true])
  } finally { FirestoreReader.prototype.watch = real; await notes.close() }
})

const value = Object.getOwnPropertyDescriptor(desktop, 'value'), layer = controller.showLayer, toast = controller.toast
afterEach(() => { controller.showLayer = layer; controller.toast = toast; if (value) Object.defineProperty(desktop, 'value', value); else delete (desktop as { value?: unknown }).value })
test('in the window: off it asks as before and says it was deleted, on it goes at once; «폴더로 이동» stands only with the folders', async () => {
  const sent: NoteChange[] = [], said: string[] = []; let answer = false, asked = 0
  ;(window as unknown as { morse: unknown }).morse = { changeNotes: async (_uid: string, change: NoteChange) => { sent.push(change) } }
  controller.toast = ((text: string) => { said.push(text) }) as typeof controller.toast
  controller.showLayer = render => {
    asked++; const box = render(() => {}) as unknown as { props: { buttons: { props: { children: { props: { onClick(): void } }[] } } } }, buttons = box.props.buttons.props.children
    setImmediate(() => buttons[answer ? 2 : 1]!.props.onClick()); return 'x'
  }
  const shelf = (on: boolean): void => { Object.defineProperty(desktop, 'value', { configurable: true, get: () => ({ activeAccountUid: 'me', spaceNotes: { shelf: on, folders: [], rows: [] } }) }) }
  shelf(false); assert.ok(!moveNoteRow('me', row('a'))); assert.equal(await trashNotes('me', ['a']), false); assert.deepEqual([asked, sent.length], [1, 0])
  answer = true; assert.equal(await trashNotes('me', ['a']), true); assert.deepEqual([asked, sent.map(change => change.kind === 'trash' && change.gone), said], [2, [true], [tr('노트를 삭제했습니다.')]])
  shelf(true); assert.ok(moveNoteRow('me', row('a'))); assert.equal(await trashNotes('me', ['b']), true); assert.deepEqual([asked, sent.map(change => change.kind === 'trash' && change.gone === true), said.length], [2, [true, false], 1])
})

test('the account asks its own switch, and the list\'s title and the discussion\'s size wait for theirs', () => {
  const read = (path: string): string => readFileSync(path, 'utf8')
  assert.match(read('src/main/accounts/session.ts'), /new SpaceNotesReader\(.*\(\) => this\.switchSoon\('note_shelf', this\.noteShelfRead\)\)/)
  assert.match(read('src/renderer/src/notes/notes-widget.tsx'), /\{shelf \? <button type="button" className="notes-place"/); assert.match(read('src/renderer/src/channels/channel-access-box.tsx'), /\{sized && next\.chatMode === 'discussion' && <DiscussionSize/)
})
