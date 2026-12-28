// The review 12-25 10:42, seen on Android: a room this account cleared, or came into later, is asked for «after its line» — and with a cursor that lies at or before that
// line, which the server may refuse («cursor position is outside the range of the original query»; an emulator may not). Here no such page leaves: down from there is the
// first page after the line, up from there is nothing and is not asked for.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { HistoryReader, JumpFailure } from '../../src/main/accounts/history-reader'
import { FirestoreReader, type WatchEvents } from '../../src/main/network/firestore-rpc'
import { documents, pageQuery, positionValue, type FirestoreDocument, type ReadDialog, type WireObject } from '../../src/main/network/firestore-values'

const me = 'me', peer = 'peer', chatId = 'c1', parent = `${documents}/chats/${chatId}`, base = 1_750_000_000
const at = (second: number, id: string, nanoseconds = 0) => ({ seconds: base + second, nanoseconds, id }), line = at(10, '', 999_000)
const cursorOf = (query: WireObject) => query.startAt as { before: boolean; values: unknown[] } | undefined

test('down from a place at or before the line: the first page after the line, with no cursor; from after it, as before', () => {
  for (const place of [at(9, 'm9'), at(10, 'm10'), at(10, 'm10', 999_000)]) {
    const query = pageQuery(parent, place, 'newer', line, 21)
    assert.equal(cursorOf(query), undefined); assert.deepEqual(query.where, { fieldFilter: { field: { fieldPath: 'createdAt' }, op: 'GREATER_THAN', value: positionValue(line) } }); assert.deepEqual(query.limit, { value: 21 })
  }
  assert.deepEqual(cursorOf(pageQuery(parent, at(11, 'm11'), 'newer', line, 21))?.values[0], positionValue(at(11, 'm11'))); assert.ok(cursorOf(pageQuery(parent, at(9, 'm9'), 'newer', null, 21)), 'a room with no line')
})
test('up from a place at or before the line there is nothing; from after it, as before, and «from this one on» takes it in', () => {
  for (const place of [at(9, 'm9'), at(10, 'm10', 999_000)]) { const query = pageQuery(parent, place, 'older', line, 21); assert.equal(cursorOf(query), undefined); assert.deepEqual(query.limit, { value: 0 }) }
  const query = pageQuery(parent, at(11, 'm11'), 'older', line, 21); assert.equal(cursorOf(query)?.before, false); assert.deepEqual(query.limit, { value: 21 })
  assert.equal(cursorOf(pageQuery(parent, at(11, 'm11'), 'older', line, 21, true))?.before, true); assert.deepEqual(pageQuery(parent, at(9, 'm9'), 'older', line, 21, true).limit, { value: 0 })
  assert.deepEqual(pageQuery(parent, null, 'older', line, 21).limit, { value: 21 }, 'the newest page')
})
test('what has nothing to read is not sent', async () => {
  const reader = new FirestoreReader({ signal: new AbortController().signal, authorize: async () => { throw new Error('asked') } } as never)
  assert.deepEqual(await reader.query(parent, pageQuery(parent, at(9, 'm9'), 'older', line, 21), new AbortController().signal), [])
  await assert.rejects(reader.query(parent, pageQuery(parent, at(11, 'm11'), 'older', line, 21), new AbortController().signal))
  const gone = new AbortController(); gone.abort(); await assert.rejects(reader.query(parent, pageQuery(parent, at(9, 'm9'), 'older', line, 21), gone.signal), 'let go is still let go')
})

const dialog = { summary: { id: chatId, version: '1:0', kind: 'direct', title: 'peer', participantUids: [me, peer], preview: '', unreadCount: 0, markedUnread: false, readPositions: {}, readSync: { status: 'ready' }, pinned: false, pinVersion: '', muted: false, archived: false, top: null },
  cutoff: line, participantNames: { [me]: 'me', [peer]: 'peer' }, accountUid: me } as unknown as ReadDialog
const doc = (second: number): FirestoreDocument => ({ name: `${parent}/messages/m${second}`, updateTime: { seconds: '1', nanos: 0 },
  fields: { createdAt: { timestampValue: { seconds: String(base + second), nanos: 0 } }, senderId: { stringValue: peer }, text: { stringValue: `m${second}` }, type: { stringValue: 'text' }, status: { stringValue: 'sent' } } } as unknown as FirestoreDocument)
test('going to a message that was cleared meanwhile: «not there», the room stays as it is, and nothing was asked with a cursor before the line', async () => {
  const asked: WireObject[] = []
  const reader = { watch: (_target: unknown, _signal: AbortSignal, events: WatchEvents) => { queueMicrotask(() => { events.snapshot(new Map([doc(12), doc(11)].map(row => [row.name, row]))); events.state('ready') }); return () => {} },
    query: async (_parent: string, query: WireObject) => { asked.push(query); return (query.limit as { value: number }).value === 0 ? [] : [doc(11), doc(12)] } } as unknown as FirestoreReader
  let revision = 0; const history = new HistoryReader(dialog, reader, () => {}, () => ++revision)
  history.start(); await new Promise(resolve => setTimeout(resolve, 0)); assert.equal(history.snapshot.status, 'ready')
  await assert.rejects(history.jump(at(9, 'm9')), error => error instanceof JumpFailure && error.code === 'missing')
  assert.deepEqual(history.snapshot.messages.map(message => message.id), ['m11', 'm12']); assert.ok(asked.length); for (const query of asked) assert.equal(cursorOf(query), undefined)
  history.close()
})
test('every page around a message is made in the one place', () => {
  for (const name of ['history-reader', 'inquiry-history']) assert.doesNotMatch(readFileSync(`src/main/accounts/${name}.ts`, 'utf8'), /\.startAt = /, name)
})
