import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { SpaceNotesReader } from '../../src/main/accounts/space-notes'
import { FirestoreReader, type WatchEvents } from '../../src/main/network/firestore-rpc'
import { documents } from '../../src/main/network/firestore-values'

// #1149 (12-28, the user: the notes keep vanishing): the notes page said nothing of a line coming back, so every short drop emptied the list, the
// note open and its editor's list under a spinner.
const name = (id: string): string => `${documents}/users/me/spaceNotes/${id}`
const doc = (id: string, at: number) => ({ name: name(id), updateTime: { seconds: String(at), nanos: 0 }, fields: { title: { stringValue: id }, body: { stringValue: 'words' }, updatedAt: { timestampValue: { seconds: String(at), nanos: 0 } } } })
const rows = (...ids: string[]) => new Map(ids.map((id, index) => [name(id), doc(id, 100 - index)])) as never
// What the network layer says of a target that was current and listens again (firestore-rpc.ts relisten).
const drop = (events: WatchEvents): void => { if (events.reconnecting) events.reconnecting(); else events.state('loading') }
async function opened(run: (made: { notes: SpaceNotesReader; watch: WatchEvents; watches: WatchEvents[]; told(): number; lock: { on: boolean }; account: AbortController }) => void): Promise<void> {
  const real = FirestoreReader.prototype.watch, watches: WatchEvents[] = [], lock = { on: false }, account = new AbortController()
  FirestoreReader.prototype.watch = function (_target, _signal, events) { watches.push(events); return () => {} }
  let told = 0; const notes = new SpaceNotesReader('me', { signal: account.signal } as never, () => !lock.on, () => { told++ })
  try {
    notes.open('one'); watches[0]!.snapshot(rows('a', 'b')); notes.select({ requestId: 'one', noteId: 'a', version: notes.snapshot.rows[0]!.version })
    assert.equal(notes.snapshot.selected?.body, 'words')
    run({ notes, watch: watches[0]!, watches, told: () => told, lock, account })
  } finally { FirestoreReader.prototype.watch = real; await notes.close() }
}
const gone = (notes: SpaceNotesReader): void => { assert.deepEqual(notes.snapshot.rows, []); assert.equal(notes.snapshot.selected ?? null, null) }

test('the line gone again and again: the list and the note open stay, the window is told nothing at all, and the next answer takes their place', () => opened(({ notes, watch, told }) => {
  const before = told()
  for (let i = 0; i < 125; i++) drop(watch)
  assert.equal(told(), before, 'nothing under the editor changes: what is being written stays'); assert.equal(notes.snapshot.status, 'ready')
  assert.deepEqual(notes.snapshot.rows.map(item => item.id), ['a', 'b']); assert.equal(notes.snapshot.selected?.body, 'words')
  watch.snapshot(rows('a')); assert.deepEqual(notes.snapshot.rows.map(item => item.id), ['a']); assert.equal(notes.snapshot.selected?.id, 'a')
}))
test('a refusal by the server empties them, before a drop and after one', () => opened(({ notes, watch }) => {
  drop(watch); watch.state('error', { code: 'denied' } as never); assert.equal(notes.snapshot.status, 'error'); gone(notes)
}))
test('locked: nothing of them is left, and an answer that comes late brings nothing back', () => opened(({ notes, watch, lock }) => {
  drop(watch); lock.on = true; notes.pause(); gone(notes); watch.snapshot(rows('a', 'b')); gone(notes); assert.throws(() => notes.open('two'))
}))
test('signed out: the same', () => opened(({ notes, watch, account }) => {
  drop(watch); account.abort(); void notes.close(); gone(notes); watch.snapshot(rows('a', 'b')); gone(notes); assert.throws(() => notes.open('two'))
}))

test('a profile and one\'s own story on screen are kept the same way', () => {
  for (const file of ['space-notes', 'contacts', 'own-story-audio', 'own-story-photo', 'own-story-video']) assert.match(readFileSync(`src/main/accounts/${file}.ts`, 'utf8'), /#1149[^\n]*\n(?: +\/\/[^\n]*\n)?\s+reconnecting: \(\) => \{\},\n\s+state: /, file)
})
