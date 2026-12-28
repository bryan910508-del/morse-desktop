import assert from 'node:assert/strict'
import { test } from 'node:test'
import { HistoryReader } from '../../src/main/accounts/history-reader'
import type { FirestoreReader, WatchEvents } from '../../src/main/network/firestore-rpc'
import { documents, type FirestoreDocument, type HeldRoom, type ReadDialog } from '../../src/main/network/firestore-values'

// #906 (contracts/blocked-peer-answer-draft.md, 계약 2 §3): in the room, what the server kept for this account alone stands among the messages by its time.
// The pages and their cursors stay the server's messages; nothing is read, asked for or taken away by a held one's id.
const chatId = 'chat1', me = 'me', peer = 'peer', base = 1_750_000_000, id = (n: number): string => `m${String(n).padStart(3, '0')}`
const at = (n: number) => ({ timestampValue: { seconds: String(base + Math.floor(n)), nanos: Math.round((n % 1) * 1e9) } })
const doc = (n: number, name = id(n), sender = peer, more = {}): FirestoreDocument => ({ name: `${documents}/chats/${chatId}/messages/${name}`, updateTime: { seconds: '1', nanos: 0 },
  fields: { createdAt: at(n), senderId: { stringValue: sender }, text: { stringValue: name }, type: { stringValue: 'text' }, status: { stringValue: 'sent' }, ...more } } as unknown as FirestoreDocument)
const mine = (n: number, name: string, more = {}): FirestoreDocument => doc(n, name, me, more)
const heldRoom = (docs: () => FirestoreDocument[], own?: Map<string, string[]>): HeldRoom => ({ list: docs, get: name => docs().find(row => row.name.endsWith(`/${name}`)) ?? null, reactions: name => own?.has(name) ? { mine: own.get(name)!, version: own.get(name)!.join() } : null, changed: () => () => {} })
const tick = () => new Promise(resolve => setTimeout(resolve, 0))

async function room(count: number, held: FirestoreDocument[], more: { cutoff?: unknown; rows?: FirestoreDocument[]; own?: Map<string, string[]> } = {}) {
  const all = more.rows ?? Array.from({ length: count }, (_, i) => doc(i + 1)), asked: string[] = []; let kept = held, revision = 0
  const dialog = { summary: { id: chatId, version: '1:0', kind: 'direct', title: 'peer', participantUids: [me, peer], preview: '', unreadCount: 0, markedUnread: false, readPositions: {}, readSync: { status: 'ready' },
    pinned: false, pinVersion: '', muted: false, archived: false, top: null }, cutoff: more.cutoff ?? null, participantNames: { [me]: 'me', [peer]: 'peer' }, accountUid: me, held: heldRoom(() => kept, more.own) } as unknown as ReadDialog
  const place = (row: FirestoreDocument): number => { const time = (row.fields.createdAt as { timestampValue: { seconds: string; nanos: number } }).timestampValue; return Number(time.seconds) - base + time.nanos / 1e9 }
  const reader = {
    watch: (target: unknown, _s: AbortSignal, events: WatchEvents, max: number) => {
      const text = JSON.stringify(target); asked.push(text)
      if (text.includes('"collectionId":"messages"')) queueMicrotask(() => { events.resumeToken?.('t1' as never); events.snapshot(new Map(all.slice(-max).map(row => [row.name, row]))); events.state('ready') })
      return () => {}
    },
    query: async (_parent: string, structured: { startAt?: { before: boolean; values: { timestampValue: { seconds: string; nanos: number } }[] }; limit: { value: number }; orderBy?: { direction: string }[] }) => {
      const from = structured.startAt!, time = from.values[0]!.timestampValue, point = Number(time.seconds) - base + time.nanos / 1e9, up = structured.orderBy?.[0]?.direction === 'ASCENDING'
      return (up ? all.filter(row => place(row) > point) : all.filter(row => from.before ? place(row) <= point : place(row) < point).reverse()).slice(0, structured.limit.value)
    }
  } as unknown as FirestoreReader
  const history = new HistoryReader(dialog, reader, () => {}, () => ++revision, () => false, () => true, () => [], () => null, () => {})
  history.start(); await tick()
  return { history, asked, names: () => history.snapshot.messages.map(message => message.id), hold: (rows: FirestoreDocument[]) => { kept = rows; history.heldChanged() } }
}

test('a held message stands where its time puts it, between two or after the last, and leaves when it is no longer kept', async () => {
  const { history, names, hold } = await room(4, [mine(4.5, 'last'), mine(2.5, 'between')])
  assert.deepEqual(names(), [id(1), id(2), 'between', id(3), id(4), 'last'])
  assert.deepEqual(history.snapshot.messages.filter(message => message.held).map(message => message.id), ['between', 'last'])
  hold([mine(4.5, 'last')]); assert.deepEqual(names(), [id(1), id(2), id(3), id(4), 'last'])
})

test('a room with nothing but held messages shows them', async () => {
  const { names } = await room(0, [mine(1, 'first')]); assert.deepEqual(names(), ['first'])
})

test('the page asked for next starts at the server’s own rows, and one above them waits until that page is here', async () => {
  const { history, names } = await room(200, [mine(200.5, 'last'), mine(60.5, 'above')])
  assert.ok(!names().includes('above')); assert.equal(names().at(-1), 'last'); assert.equal(history.snapshot.after?.id, id(200)); assert.equal(history.snapshot.before?.id, names()[0])
  while (history.snapshot.hasMore && !names().includes('above')) await history.older(history.snapshot.before!)
  assert.equal(names()[names().indexOf('above') - 1], id(60)); assert.equal(new Set(names()).size, names().length)
})

test('in a window that does not reach the newest, one further down is not shown; a held message is jumped to', async () => {
  const { history, names } = await room(300, [mine(300.5, 'last'), mine(50.5, 'there')])
  const position = await history.messageTarget('there'); assert.equal(position?.id, 'there')
  const shown = await history.jump(position!); assert.equal(shown.focusMessageId, 'there'); assert.equal(shown.newerAvailable, true)
  assert.equal(names()[names().indexOf('there') + 1], id(51)); assert.ok(!names().includes('last'))
})

test('the room is read to the server’s newest message, never to a held one', async () => {
  const { history } = await room(4, [mine(4.5, 'last')]); assert.equal(history.bottomReadTarget(history.snapshot.revision)?.id, id(4))
})

test('a reply to a held message has its words, and nobody is asked for them', async () => {
  const { history, asked } = await room(3, [mine(3.5, 'said'), mine(3.7, 'reply', { replyToId: { stringValue: 'said' } })])
  const reply = history.snapshot.messages.at(-1)!; assert.equal(reply.id, 'reply'); assert.ok(reply.reply); assert.notEqual(reply.reply!.state, 'unavailable'); assert.notEqual(reply.reply!.state, 'loading')
  assert.ok(!asked.some(text => text.includes('/messages/said')))
})

test('one from before the room was cleared is not shown', async () => {
  const { names } = await room(0, [mine(9, 'after'), mine(3, 'before')], { cutoff: { seconds: base + 5, nanoseconds: 0, id: '' }, rows: [doc(8)] }); assert.deepEqual(names(), [id(8), 'after'])
})

test('a held message is one to act on: found by its version, and by what was seen of it', async () => {
  const { history } = await room(2, [mine(2.5, 'held')]), message = history.snapshot.messages.at(-1)!
  assert.equal(history.actionMessage('held', message.version)?.id, 'held'); assert.equal(history.versionOf('held'), message.version); assert.ok(history.mediaDocument('held'))
})

test('what this account set on a message both read is shown as its own, also while the other’s arrive; without it, the message’s own', async () => {
  const own = new Map([[id(1), ['❤️']]]), { history, hold } = await room(2, [], { own }), at = (n: number) => history.snapshot.messages[n]!.reactions.map(one => [one.emoji, one.count, one.selected])
  assert.deepEqual(at(0), [['❤️', 1, true]]); assert.deepEqual(at(1), [])
  history.reactionUpdated(id(1), { '👍': [peer] }, 3); assert.deepEqual(at(0), [['👍', 1, false], ['❤️', 1, true]])
  const stamp = () => [history.snapshot.messages[0]!.ownReactions, history.snapshot.messages[1]!.ownReactions]; assert.deepEqual(stamp(), ['❤️', undefined]); own.set(id(1), []); hold([]); assert.deepEqual(stamp(), ['', undefined], 'theirs, not the message’s')
  own.clear(); hold([]); assert.deepEqual(at(0), [['👍', 1, false]]); assert.deepEqual(stamp(), [undefined, undefined])
})

test('a room opened again is judged by the room document’s newest message, not by a held one after it', async () => {
  const kept = { documents: [doc(2), doc(1)], token: null, limit: 81, hasMore: false }
  const dialog = (roomTop: unknown) => ({ summary: { id: chatId, version: '1:0', kind: 'direct', title: 'peer', participantUids: [me, peer], preview: '', unreadCount: 0, markedUnread: false, readPositions: {}, readSync: { status: 'ready' },
    pinned: false, pinVersion: '', muted: false, archived: false, top: { seconds: base + 9, nanoseconds: 0, id: chatId }, topMessageId: 'held' }, cutoff: null, participantNames: { [me]: 'me', [peer]: 'peer' }, accountUid: me, roomTop, held: heldRoom(() => [mine(9, 'held')]) }) as unknown as ReadDialog
  const open = (roomTop: unknown) => { let n = 0; const history = new HistoryReader(dialog(roomTop), { watch: () => () => {} } as unknown as FirestoreReader, () => {}, () => ++n, () => false, () => true, () => [], () => kept as never, () => {})
    history.start(); const { keptStale, messages } = history.snapshot; history.close(); return { stale: keptStale === true, last: messages.at(-1)?.id } }
  assert.deepEqual(open({ top: { seconds: base + 2, nanoseconds: 0, id: chatId }, topMessageId: id(2) }), { stale: false, last: 'held' }); assert.equal(open({ top: { seconds: base + 5, nanoseconds: 0, id: chatId }, topMessageId: id(5) }).stale, true)
})
