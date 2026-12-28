// #477, contracts/group-invite-link.md §10-7: in a group that shows a new member nothing from before they came, the rules may hold their line too. Every list is
// then asked for from after the exact line, and a message from before it, asked for by its id, is refused rather than absent: one not to be seen, asked for once.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mock, test } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import { TopicDeletionStop } from '../../src/main/accounts/forum-topic-deletion'
import { readMessage, watchMessages } from '../../src/main/accounts/held-messages'
import { decodeHistoryClears, HiddenChats } from '../../src/main/accounts/hidden-chats'
import type { HistoryClearSession } from '../../src/main/accounts/history-clears'
import { HistoryReader } from '../../src/main/accounts/history-reader'
import { AccountSession } from '../../src/main/accounts/session'
import { MessageActions } from '../../src/main/messaging/message-actions'
import { FirestoreReader, type WatchEvents } from '../../src/main/network/firestore-rpc'
import { beforeMyLine, documents, ReadFailure, type FirestoreDocument, type ReadDialog } from '../../src/main/network/firestore-values'
import { executeMessageAction } from '../../src/main/storage/message-action-table'
import { positionAt } from '../../src/shared/model'

const chat = 'g1', me = 'me', base = 1_790_000_000, signal = new AbortController().signal
const refused = () => new ReadFailure('permission', 'PERMISSION_DENIED')
// The end of a millisecond, in whole microseconds, as the server writes a line.
const line = { seconds: base + 5, nanoseconds: 122_999_000, id: '' }
const dialog = (fields: Record<string, unknown> = { newMemberHistory: 'joined' }, cutoff: unknown = line): ReadDialog => ({ summary: { id: chat, version: '1:0', kind: 'group', title: 'g', participantUids: [me, 'ann'], preview: '',
  unreadCount: 0, markedUnread: false, readPositions: {}, readSync: { status: 'ready' }, pinned: false, pinVersion: '', muted: false, archived: false, top: null, ...fields },
cutoff, participantNames: { [me]: 'me', ann: 'ann' }, accountUid: me } as unknown as ReadDialog)
const path = (id: string) => `${documents}/chats/${chat}/messages/${id}`
const doc = (index: number): FirestoreDocument => ({ name: path(`m${index}`), updateTime: { seconds: '1', nanos: 0 }, fields: { createdAt: { timestampValue: { seconds: String(base + index), nanos: 0 } },
  senderId: { stringValue: 'ann' }, text: { stringValue: 'x' }, type: { stringValue: 'text' }, status: { stringValue: 'sent' } } } as unknown as FirestoreDocument)
const session = AccountSession.prototype as unknown as { historyClearSession(this: unknown, auth: unknown): HistoryClearSession; eventGone(this: unknown, chatId: string, id: string): Promise<boolean>; deleteTopic(this: unknown, chatId: string, id: string, signal: AbortSignal): Promise<void> }
const tick = () => new Promise(resolve => setTimeout(resolve, 5))

test('a refusal says «from before my line» only in such a group, and only when the rules gave it', () => {
  assert.equal(beforeMyLine(dialog(), refused()), true)
  assert.equal(beforeMyLine(dialog({}), refused()), false, 'a group that shows its past'); assert.equal(beforeMyLine(undefined, refused()), false)
  for (const other of [new ReadFailure('permission'), new ReadFailure('permission', 'UNAUTHENTICATED'), new ReadFailure('network', 'UNAVAILABLE'), new Error('x')]) assert.equal(beforeMyLine(dialog(), other), false)
})
test('the first unread and a day\'s first message are looked for after the line, never on it', async () => {
  const asked: { op: string; value: unknown }[] = []
  const reader = { watch: (_t: unknown, _s: AbortSignal, events: WatchEvents) => { queueMicrotask(() => { events.snapshot(new Map([[path('m9'), doc(9)]])); events.state('ready') }); return () => {} },
    query: async (_parent: string, query: { where: { fieldFilter: { op: string; value: unknown } } }) => { asked.push(query.where.fieldFilter); return [doc(9)] } } as unknown as FirestoreReader
  let revision = 0
  const history = new HistoryReader(dialog(), reader, () => {}, () => ++revision); history.start(); await tick()
  const at = { timestampValue: { seconds: String(line.seconds), nanos: line.nanoseconds } }
  assert.equal((await history.dateTarget(base * 1000))?.id, 'm9'); assert.equal((await history.unreadTarget({ at: base * 1000, id: '' }, me))?.id, 'm9')
  assert.deepEqual(asked.map(entry => entry.op), ['GREATER_THAN', 'GREATER_THAN']); assert.equal(JSON.stringify(asked[0]!.value).includes(String(line.nanoseconds)), true, JSON.stringify(asked[0]!.value) + JSON.stringify(at))
  asked.length = 0; await history.dateTarget((base + 7) * 1000); await history.unreadTarget({ at: (base + 7) * 1000, id: '' }, me)
  assert.deepEqual(asked.map(entry => entry.op), ['GREATER_THAN_OR_EQUAL', 'GREATER_THAN_OR_EQUAL'], 'a later moment is read from, as before')
})
test('the «came in» line itself, written in the very next millisecond after the line, is asked for and shown (seen on the iPhone: a line moved up a millisecond left it out)', async () => {
  const came = (nanos: number) => ({ ...doc(5), name: path('came'), fields: { ...doc(5).fields, createdAt: { timestampValue: { seconds: String(base + 5), nanos } } } }) as FirestoreDocument
  for (const nanos of [123_000_000, 123_000_001, 123_456_000]) {
    let listened: { structuredQuery: { where: { fieldFilter: { op: string; value: { timestampValue: { nanos: number } } } } } } | null = null
    const reader = { watch: (target: { query: typeof listened }, _s: AbortSignal, events: WatchEvents) => { listened = target.query; queueMicrotask(() => { events.snapshot(new Map([[path('came'), came(nanos)]])); events.state('ready') }); return () => {} }, query: async () => [came(nanos)] } as unknown as FirestoreReader
    const history = new HistoryReader(dialog(), reader, () => {}, () => 1); history.start(); await tick()
    const filter = listened!.structuredQuery.where.fieldFilter; assert.equal(filter.op, 'GREATER_THAN'); assert.equal(filter.value.timestampValue.nanos, line.nanoseconds); assert.ok(nanos > filter.value.timestampValue.nanos)
    assert.deepEqual(history.snapshot.messages.map(message => message.id), ['came']); assert.equal((await history.unreadTarget({ at: 0, id: '' }, me))?.id, 'came'); history.close()
  }
})
test('a message opened by its id that is from before the line is one that is not there', async () => {
  let failure: Error = refused()
  const reader = { watch: (_t: unknown, _s: AbortSignal, events: WatchEvents) => { queueMicrotask(() => { events.snapshot(new Map([[path('m9'), doc(9)]])); events.state('ready') }); return () => {} },
    query: async () => { throw failure }, getDocument: async () => { throw failure } } as unknown as FirestoreReader
  const history = new HistoryReader(dialog(), reader, () => {}, () => 1); history.start(); await tick()
  assert.equal(await history.messageTarget('m1'), null); assert.equal(await readMessage(reader, dialog(), 'm1', signal), null)
  await assert.rejects(readMessage(reader, dialog({}), 'm1', signal), 'elsewhere a refusal is a refusal')
  failure = new ReadFailure('network', 'UNAVAILABLE'); await assert.rejects(history.messageTarget('m1')); await assert.rejects(readMessage(reader, dialog(), 'm1', signal))
})
function names(refusedIds: string[], answer?: (name: string) => Error | null) {
  const listens: string[][] = [], reads: string[] = [], snapshots: string[][] = [], states: string[] = []; let stops = 0
  const none = (name: string): boolean => refusedIds.some(id => path(id) === name)
  const reader = { watch: (target: { documents: { documents: string[] } }, _s: AbortSignal, events: WatchEvents) => { const wanted = target.documents.documents; listens.push(wanted)
    queueMicrotask(() => { if (wanted.some(none)) events.state('error', refused()); else { events.snapshot(new Map(wanted.filter(name => name !== path('m7')).map(name => [name, { name, fields: {} } as unknown as FirestoreDocument]))); events.state('ready') } })
    return () => { stops++ } },
  getDocument: async (name: string) => { reads.push(name); const failure = answer?.(name); if (failure) throw failure; if (none(name)) throw refused(); return null } } as unknown as FirestoreReader
  const start = (room: ReadDialog, ids: string[]) => watchMessages(reader, room, ids.map(path), signal, { snapshot: rows => { snapshots.push([...rows.keys()].map(name => name.slice(-2))) }, state: state => { states.push(state) } }, ids.length)
  return { listens, reads, snapshots, states, start, stops: () => stops }
}
test('answers\' originals and pins: one from before the line does not take the others with it, and is asked for once', async () => {
  const some = names(['m1', 'm2']); const stop = some.start(dialog(), ['m1', 'm2', 'm7', 'm8', 'm9']); await tick()
  assert.deepEqual(some.snapshots, [['m8', 'm9']]); assert.deepEqual(some.states, ['ready'], 'nothing is said to be wrong')
  assert.deepEqual(some.listens.map(list => list.length), [5, 3]); assert.equal(some.reads.length, 5); await tick(); assert.equal(some.listens.length, 2)
  stop(); assert.equal(some.stops() >= 1, true)
  const all = names(['m1', 'm2']); all.start(dialog(), ['m1', 'm2']); await tick()
  assert.deepEqual([all.snapshots, all.states, all.listens.length], [[[]], ['ready'], 1])
  const elsewhere = names(['m1']); elsewhere.start(dialog({}), ['m1', 'm8']); await tick()
  assert.deepEqual([elsewhere.snapshots, elsewhere.states, elsewhere.reads.length], [[], ['error'], 0])
})
test('the originals: a refusal that is none of them, or a connection gone meanwhile, ends as an error does', async () => {
  let first = true
  const reader = { watch: (_t: unknown, _s: AbortSignal, events: WatchEvents) => { queueMicrotask(() => events.state('error', refused())); return () => {} }, getDocument: async () => { if (first) return null; throw new ReadFailure('network', 'UNAVAILABLE') } } as unknown as FirestoreReader
  for (const _ of [0, 1]) {
    const states: string[] = []; let listens = 0
    watchMessages({ ...reader, watch: ((...args: Parameters<FirestoreReader['watch']>) => { listens++; return reader.watch(...args) }) } as never, dialog(), [path('m8'), path('m9')], signal, { snapshot: () => {}, state: state => { states.push(state) } }, 2)
    await tick(); assert.deepEqual([states, listens], [['error'], 1]); first = false
  }
  const gone = names(['m1']), stop = gone.start(dialog(), ['m1', 'm8']); stop(); await tick(); assert.deepEqual([gone.snapshots, gone.states], [[], []], 'nothing after it was left')
})
test('a reaction still to go for a message from before the line is let go, not asked for again and again', async () => {
  const db = new Database(':memory:')
  db.exec(`CREATE TABLE message_actions (sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL,
    chat_id TEXT NOT NULL, message_id TEXT NOT NULL, digest TEXT NOT NULL, payload TEXT, state TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '');
    CREATE UNIQUE INDEX action_pending ON message_actions(chat_id,message_id) WHERE state IN ('queued','uncertain');`)
  const rows = () => executeMessageAction(db, { kind: 'action-list' } as never) as unknown[]
  for (const [fields, left] of [[{ newMemberHistory: 'joined' }, 0], [{}, 1]] as const) {
    const actions = new MessageActions(me, { signal, sender: { ready: true, reactions: true, react: async () => ({ ok: true }) } } as never, (async (command: never) => executeMessageAction(db, command)) as never,
      (() => ({ ready: true, reader: { query: async (_p: string, query: { from: { collectionId: string }[] }) => { if (query.from[0]!.collectionId === 'messages') throw refused(); return [] } }, dialogs: new Map([[chat, dialog(fields)]]) })) as never, () => {})
    await actions.enqueue(chat, { id: `a${left}`, messageId: 'm1', version: '1:0', kind: 'reaction', reactions: ['👍'] } as never, { version: '1:0', serverConfirmed: true, text: 'x', kind: 'text', encrypted: false, system: false, reactions: [] } as never)
    await new Promise(resolve => setTimeout(resolve, 20)); assert.equal(rows().length, left); await actions.close()
  }
  db.close()
})
test('clearing the room finds its newest after the line of the coming-in, which is the server\'s own and not a clear made later', async () => {
  const stamp = (seconds: number, nanos: number) => ({ timestampValue: { seconds: String(seconds), nanos } })
  const clears = decodeHistoryClears([{ name: `${documents}/users/${me}/historyClears/chat_${chat}`, fields: { kind: { stringValue: 'chat' }, roomId: { stringValue: chat }, cutoff: stamp(base + 9, 0), joinCutoff: stamp(line.seconds, line.nanoseconds) } } as never], me)
  const chats = new HiddenChats(async () => [] as never, () => {})
  assert.equal(chats.joinLine(chat), null); chats.joinedFrom(chat, (base + 5) * 1000 + 122); assert.deepEqual(chats.joinLine(chat), line)
  chats.setServer(clears.chats); assert.deepEqual(chats.joinLine(chat), line); assert.deepEqual(chats.cutoff(chat), { seconds: base + 9, nanoseconds: 0, id: '' })
  chats.setServer(new Map([[chat, { cutoff: positionAt(base * 1000, ''), removeRow: false }]])); assert.equal(chats.joinLine(chat), null)
  const wheres: unknown[] = [], query = mock.method(FirestoreReader.prototype, 'query', async (_parent: string, asks: { where: unknown }) => { wheres.push(asks.where); return [doc(9)] })
  try {
    const seen = { seconds: base + 9, nanoseconds: 0 }, stampOf = (at: { seconds: number; nanoseconds: number }) => ({ timestampValue: { seconds: String(at.seconds), nanos: at.nanoseconds } })
    const newest = async (at: unknown) => (await session.historyClearSession.call({ held: { newest: async () => null }, hiddenChats: { joinLine: () => at }, index: new Map() }, { signal } as never).newest(chat, seen, signal, true))?.id
    const upTo = { fieldFilter: { field: { fieldPath: 'createdAt' }, op: 'LESS_THAN_OR_EQUAL', value: stampOf(seen) } }
    assert.equal(await newest(line), 'm9'); assert.equal(await newest(null), 'm9')
    assert.deepEqual(JSON.parse(JSON.stringify(wheres)), JSON.parse(JSON.stringify([{ compositeFilter: { op: 'AND', filters: [{ fieldFilter: { field: { fieldPath: 'createdAt' }, op: 'GREATER_THAN', value: stampOf(line) } }, upTo] } }, upTo])))
  } finally { query.mock.restore() }
})
test('the other reads by an id take the same answer: a notice, a reaction\'s notice, a reminder; a topic\'s deletion stops', async () => {
  const read = (file: string) => readFileSync(file, 'utf8')
  assert.match(read('src/main/messaging/notifications.ts'), /await unlessBeforeMyLine\(candidateDialog, reader\.query\(/)
  assert.match(read('src/main/messaging/reaction-notifications.ts'), /await unlessBeforeMyLine\(opened, reader\.query\(/)
  let failure: Error = refused()
  const account = (fields: Record<string, unknown>) => { const room = dialog({ createdBy: me, ...fields }), reader = { getDocument: async () => { throw failure }, query: async () => { throw failure } }
    return { closed: false, locked: false, status: 'ready', connection: 'ready', chatsCurrent: true, reader, index: new Map([[chat, room]]), hiddenMessages: { has: () => false }, held: { get: () => null }, credentials: { signal }, profile: { uid: me } } }
  assert.equal(await session.eventGone.call(account({ newMemberHistory: 'joined' }), chat, 'm1'), true); await assert.rejects(session.eventGone.call(account({}), chat, 'm1'))
  const remove = (fields: Record<string, unknown>): Promise<unknown> => session.deleteTopic.call(account(fields), chat, 'topic', signal).then(() => null, error => error)
  assert.ok(await remove({ newMemberHistory: 'joined' }) instanceof TopicDeletionStop, 'not asked for twelve times'); assert.equal(await remove({}), failure)
  failure = new ReadFailure('network', 'UNAVAILABLE'); assert.equal(await remove({ newMemberHistory: 'joined' }), failure)
})
