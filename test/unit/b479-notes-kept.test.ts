import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { FirestoreReader } from '../../src/main/network/firestore-rpc'
import { SpaceNotesReader } from '../../src/main/accounts/space-notes'
import { documents } from '../../src/main/network/firestore-values'

// #479 (12-21, reports/desktop/2026-12-21-479-notes-kept.md): the notes tab opened a new reader and listen every time it was
// entered, and every edit reopened it, so the list showed a spinner each time. tdesktop holds its lists in Data::Session for the
// session (Dialogs::MainList in data_session.h) and a change arrives as an update to the same list. The first page stays live while
// the account is in the window; leaving the account or locking closes it.
const name = (id: string) => `${documents}/users/me/spaceNotes/${id}`
const doc = (id: string, at: number) => ({ name: name(id), updateTime: { seconds: String(at), nanos: 0 }, fields: { title: { stringValue: id }, body: { stringValue: 'b' }, updatedAt: { timestampValue: { seconds: String(at), nanos: 0 } } } })
function harness() {
  const watches: { events: { snapshot(rows: Map<string, unknown>): void; state(state: string): void }; closed: boolean }[] = []
  const watch = FirestoreReader.prototype.watch, close = FirestoreReader.prototype.close
  ;(FirestoreReader.prototype as unknown as { watch: unknown }).watch = function (target: unknown, _s: AbortSignal, events: never) { if (!JSON.stringify(target).includes('noteFolders')) watches.push({ events, closed: false }); return () => {} }
  ;(FirestoreReader.prototype as unknown as { close: unknown }).close = function () { const last = watches.at(-1); if (last) last.closed = true }
  const notes = new SpaceNotesReader('me', { signal: new AbortController().signal } as never, () => true, () => {})
  // Closed with it: the folders are asked for a turn later (#1148), and would be asked of the real line.
  const restore = () => { notes.pause(); FirestoreReader.prototype.watch = watch; FirestoreReader.prototype.close = close }
  return { notes, watches, restore }
}

test('#479 leaving the notes tab and coming back draws the rows it holds at once — no second listen', () => {
  const { notes, watches, restore } = harness()
  try {
    notes.open('first')
    watches[0].events.snapshot(new Map([[name('a'), doc('a', 1)]]))
    assert.equal(notes.snapshot.status, 'ready')
    notes.dismiss('first')
    notes.open('second')
    assert.equal(watches.length, 1, 'the listen of the first page is kept, not opened again')
    assert.equal(notes.snapshot.status, 'ready'); assert.equal(notes.snapshot.requestId, 'second')
    assert.deepEqual(notes.snapshot.rows.map(row => row.id), ['a'])
    watches[0].events.snapshot(new Map([[name('a'), doc('a', 1)], [name('b'), doc('b', 2)]]))
    assert.deepEqual(notes.snapshot.rows.map(row => row.id), ['b', 'a'], 'a change comes into the same list')
  } finally { restore() }
})

test('#479 the lock and the account leaving the window close the kept list', () => {
  const { notes, watches, restore } = harness()
  try {
    notes.open('first'); watches[0].events.snapshot(new Map([[name('a'), doc('a', 1)]]))
    notes.dismiss('first'); notes.pause()
    notes.open('second')
    assert.equal(watches.length, 2, 'after a pause the list is read again')
  } finally { restore() }
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session.slice(session.indexOf('  leaveWindow(): void {'), session.indexOf('\n  }\n', session.indexOf('  leaveWindow(): void {'))), /this\.spaceNotes\.(?:pause|leaveWindow)\(\)/)
  // Rejoin 12-23: SR14 #3 closes the notes through spaceNotes.leaveWindow, which is the pause itself.
  assert.match(readFileSync('src/main/accounts/space-notes.ts', 'utf8'), /leaveWindow\(\): void \{ this\.pause\(\) \}/)
})

test('#479 a reload that names a note waits for that note in the rows, not only for the list to stop loading', () => {
  const state = readFileSync('src/renderer/src/notes/notes-state.ts', 'utf8')
  assert.match(state, /select \? value\.rows\.some\(row => row\.id === select\)/)
})
