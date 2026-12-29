import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { SpaceNotesReader } from '../../src/main/accounts/space-notes'
import { FirestoreReader, type WatchEvents } from '../../src/main/network/firestore-rpc'
import { documents } from '../../src/main/network/firestore-values'

// #1149 (12-28, the user: a spinner when the notes are opened): the notes page said nothing of a line coming back, so every short drop emptied the list, the
// note open and its editor's list under a spinner; and the first opening of a run always waited for the server, beside a read of its own for the row's line.
const settle = async (): Promise<void> => { for (let i = 0; i < 4; i++) await new Promise(resolve => setImmediate(resolve)) }
const name = (id: string): string => `${documents}/users/me/spaceNotes/${id}`
const doc = (id: string, at: number) => ({ name: name(id), updateTime: { seconds: String(at), nanos: 0 }, fields: { title: { stringValue: id }, body: { stringValue: 'words' }, updatedAt: { timestampValue: { seconds: String(at), nanos: 0 } } } })
async function reader(run: (made: { notes: SpaceNotesReader; watches: WatchEvents[]; reads: unknown[]; rows(...ids: string[]): Map<string, never>; drop(events: WatchEvents): void; lock: { on: boolean } }) => Promise<void>): Promise<void> {
  const real = { watch: FirestoreReader.prototype.watch, query: FirestoreReader.prototype.query }, watches: WatchEvents[] = [], reads: unknown[] = [], lock = { on: false }
  FirestoreReader.prototype.watch = function (target, _signal, events) { if (!JSON.stringify(target).includes('noteFolders')) watches.push(events); return () => {} }
  FirestoreReader.prototype.query = async function (_parent: string, asked: unknown) { reads.push(asked); return [doc('read', 5)] as never }
  const notes = new SpaceNotesReader('me', { signal: new AbortController().signal } as never, () => !lock.on, () => {})
  try {
    await run({ notes, watches, reads, lock, rows: (...ids) => new Map(ids.map((id, index) => [name(id), doc(id, 100 - index)])) as never,
      // What the network layer says of a target that was current and listens again (firestore-listen.ts relisten).
      drop: events => { if (events.reconnecting) events.reconnecting(); else events.state('loading') } })
  } finally { Object.assign(FirestoreReader.prototype, real); await notes.close() }
}

test('the line gone for a moment: the list and the note open stay, and the next answer takes their place', () => reader(async ({ notes, watches, rows, drop }) => {
  notes.open('one'); watches[0]!.snapshot(rows('a', 'b')); const row = notes.snapshot.rows[0]!
  notes.select({ requestId: 'one', noteId: 'a', version: row.version }); drop(watches[0]!)
  assert.equal(notes.snapshot.status, 'ready'); assert.deepEqual(notes.snapshot.rows.map(item => item.id), ['a', 'b']); assert.equal(notes.snapshot.selected?.body, 'words')
  watches[0]!.snapshot(rows('a')); assert.deepEqual(notes.snapshot.rows.map(item => item.id), ['a']); assert.equal(notes.snapshot.selected?.id, 'a')
}))

test('the row\'s line opens the first page ahead: the notes tab stands ready, and nothing is read twice', () => reader(async ({ notes, watches, reads, rows }) => {
  const line = notes.listPreview(); await settle(); assert.equal(watches.length, 1); watches[0]!.snapshot(rows('a', 'b'))
  assert.equal((await line)?.line, 'a'); notes.open('one')
  assert.equal(notes.snapshot.status, 'ready', 'no spinner'); assert.equal(notes.snapshot.requestId, 'one')
  notes.dismiss('one'); assert.equal((await notes.listPreview())?.line, 'a'); assert.equal(watches.length, 1); assert.equal(reads.length, 0)
}))

test('pressed before it has come, it is the same page; locked or closed meanwhile, the row is told nothing', () => reader(async ({ notes, watches, reads, rows, lock }) => {
  const line = notes.listPreview(); notes.open('one'); assert.equal(watches.length, 1); watches[0]!.snapshot(rows()); assert.equal(await line, null, 'no notes at all')
  notes.pause(); const other = notes.listPreview(); lock.on = true; notes.pause(); await assert.rejects(other); await assert.rejects(notes.listPreview())
  assert.equal(notes.snapshot.rows.length, 0); assert.equal(watches.length, 2); assert.equal(reads.length, 0)
}))

test('a page that cannot be shown leaves the row its own read, as before', () => reader(async ({ notes, watches, reads }) => {
  const line = notes.listPreview(); await settle(); watches[0]!.state('error'); assert.equal((await line)?.line, 'read'); assert.equal(reads.length, 1)
}))

test('no listener takes away what it has shown because the line is coming back', () => {
  const forgetful: string[] = []
  for (const file of (readdirSync('src/main', { recursive: true }) as string[]).filter(path => path.endsWith('.ts') && !/firestore-(?:rpc|listen)\.ts$/.test(path))) {
    const source = readFileSync(`src/main/${file}`, 'utf8')
    for (const match of source.matchAll(/(?:\.watch|(?<!function )\b(?:watchMessages|watchNamed))\(/g)) {
      let end = match.index + match[0].length
      for (let depth = 1; end < source.length && depth; end++) depth += source[end] === '(' ? 1 : source[end] === ')' ? -1 : 0
      const call = source.slice(match.index, end), state = /\bstate: /.exec(call)
      // Silent about it is fine where the state does nothing, or only takes an end by an error.
      if (state && !/reconnecting|\.\.\.events/.test(call) && !/^state: \(\) => \{\}/.test(call.slice(state.index)) && !/^state: state => \{\s*(?:\/\/[^\n]*\n\s*)*if \((?:state === 'error'|[^\n]*\|\| state !== 'error'\) return)/.test(call.slice(state.index))) forgetful.push(file)
    }
  }
  assert.deepEqual(forgetful, [])
  assert.match(readFileSync('src/renderer/src/dialogs/dialogs-widget.tsx', 'utf8'), /if \(section !== 'notes' && chatsShown\) refreshNotesPreview\(accountUid\)/, 'the chats first')
})
