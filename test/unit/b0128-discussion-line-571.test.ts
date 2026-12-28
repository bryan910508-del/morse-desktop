// #571 (contracts/571-discussion-history-server.md §4): the server may keep from one who only subscribes what came before in a discussion that hides it. Every
// list is asked for from when they subscribed; one asked for by its id is refused, not absent; and a refusal that comes before this app has heard says nothing.
import assert from 'node:assert/strict'
import { mock, test } from 'node:test'
import { ChannelDiscussionHistory } from '../../src/main/accounts/channel-discussion-history'
import { readMessage, watchMessages } from '../../src/main/accounts/held-messages'
import type { HistoryClearSession } from '../../src/main/accounts/history-clears'
import { HistoryReader } from '../../src/main/accounts/history-reader'
import { MessageSearch } from '../../src/main/accounts/message-search'
import { AccountSession } from '../../src/main/accounts/session'
import { FirestoreReader, type WatchEvents } from '../../src/main/network/firestore-rpc'
import { decodeDialog, documents, messagesQuery, newerMessagesQuery, ReadFailure, roomMediaQuery, type FirestoreDocument, type ReadDialog } from '../../src/main/network/firestore-values'

const me = 'me', channel = 'ch1', chat = 'channel_discuss_ch1', base = 1_790_000_000, since = { seconds: base + 5, nanoseconds: 250_000_000 }
const text = (stringValue: string) => ({ stringValue }), yes = (booleanValue: boolean) => ({ booleanValue }), at = (seconds: number, nanos = 0) => ({ timestampValue: { seconds: String(seconds), nanos } })
const refused = () => new ReadFailure('permission', 'PERMISSION_DENIED')
const tick = () => new Promise(resolve => setTimeout(resolve, 5))
const path = (id: string) => `${documents}/chats/${chat}/messages/${id}`
const doc = (index: number): FirestoreDocument => ({ name: path(`m${index}`), updateTime: { seconds: '1', nanos: 0 }, fields: { createdAt: at(base + index), senderId: text('ann'), text: text('x'), type: text('text'), status: text('sent') } } as unknown as FirestoreDocument)
interface Room { visible?: boolean; marked?: boolean; owner?: string; admin?: boolean; subscribed?: boolean; version?: number; cleared?: number }
// The account's own watch of the channel, and the room as the list decodes it each time.
function room(first: Room = {}) {
  let now: Room = first, events: WatchEvents | null = null, changes = 0
  const history = new ChannelDiscussionHistory(me, new AbortController().signal, () => { changes++ })
  const chatDoc = () => ({ name: `${documents}/chats/${chat}`, updateTime: { seconds: String(now.version ?? 1), nanos: 0 }, fields: { type: text('group'), isChannelDiscussion: yes(true), channelId: text(channel), createdBy: text(now.owner ?? 'owner'),
    participantUids: { arrayValue: { values: [text(me), text('ann')] } }, lastMessageAt: at(base + 9), lastMessage: text('x'), ...(now.marked ? { historyFromSubscription: yes(true) } : {}), ...(now.cleared ? { historyRevokedAt: at(now.cleared) } : {}) } }) as unknown as FirestoreDocument
  const say = (next: Room = now): void => {
    now = next
    const name = `${documents}/channels/${channel}`, rows: [string, Record<string, unknown>][] = [[name, { ownerId: text(now.owner ?? 'owner'), discussionChatId: text(chat), discussionHistoryVisible: yes(now.visible ?? true), adminIds: { arrayValue: { values: now.admin ? [text(me)] : [] } } }]]
    if (now.subscribed !== false) rows.push([`${name}/subscribers/${me}`, { uid: text(me), subscribedAt: at(since.seconds, since.nanoseconds) }])
    if (now.admin) rows.push([`${name}/admins/${me}`, { uid: text(me) }])
    events!.snapshot(new Map(rows.map(([key, fields]) => [key, { name: key, updateTime: { seconds: '1', nanos: 0 }, fields } as unknown as FirestoreDocument])))
  }
  history.setSource({ watch: (_target: unknown, _signal: AbortSignal, given: WatchEvents) => { events = given; return () => {} } } as unknown as FirestoreReader, new Map([[chat, chatDoc()]]))
  say(); changes = 0
  return { say, dialog: (): ReadDialog => { const dialog = decodeDialog(chatDoc(), me); history.apply(chatDoc(), dialog); return dialog }, changes: () => changes }
}
const from = (query: unknown): unknown => { const where = (query as { where?: { fieldFilter?: { op: string; value: { timestampValue: unknown } } } }).where?.fieldFilter; return where ? [where.op, where.value.timestampValue] : null }
const line = { seconds: since.seconds, nanoseconds: since.nanoseconds, id: '' }

test('a discussion that hides its past, or that the server still keeps it from, is read from when one subscribed; its owner and those who run it read all', () => {
  assert.equal(room().dialog().cutoff, null)
  assert.deepEqual(room({ visible: false }).dialog().cutoff, line)
  assert.deepEqual(room({ marked: true }).dialog().cutoff, line, 'the channel shows it again, the server\'s mark is not off yet')
  for (const all of [{ owner: me }, { admin: true }]) for (const hidden of [{ visible: false }, { marked: true }, { visible: false, marked: true }]) {
    const dialog = room({ ...all, ...hidden }).dialog(); assert.deepEqual([dialog.cutoff, dialog.summary.historyAccess, dialog.subscribed], [null, 'ready', undefined])
  }
  const unknown = room({ visible: false, subscribed: false }).dialog(); assert.equal(unknown.summary.historyAccess, 'blocked', 'nothing is shown where the moment is not known')
})
test('every list of such a room says the line: the newest, further up, further down, photos', () => {
  const dialog = room({ visible: false }).dialog(), place = { seconds: base + 8, nanoseconds: 0, id: 'm8' }
  const first = from(messagesQuery(dialog)) as [string, { seconds: string; nanos: number }]
  assert.equal(first[0], 'GREATER_THAN'); assert.deepEqual([Number(first[1].seconds), first[1].nanos], [since.seconds, since.nanoseconds])
  for (const query of [messagesQuery(dialog, place), newerMessagesQuery(dialog, place)]) assert.deepEqual(from(query), first)
  const media = roomMediaQuery(dialog, place, 'older') as { where: { compositeFilter: { filters: unknown[] } } }; assert.deepEqual(from({ where: media.where.compositeFilter.filters[1] }), first)
})
function opened(dialog: ReadDialog, query: () => Promise<FirestoreDocument[]> = async () => []) {
  const listens: WatchEvents[] = []
  const reader = { watch: (_t: unknown, _s: AbortSignal, events: WatchEvents) => { listens.push(events); return () => {} }, query, getDocument: async () => { throw refused() } } as unknown as FirestoreReader
  const history = new HistoryReader(dialog, reader, () => {}, () => 1); history.start()
  return { history, reader, listens, show: async () => { listens[0]!.snapshot(new Map([1, 9].map(index => [path(`m${index}`), doc(index)]))); listens[0]!.state('ready'); await tick() } }
}
test('the owner hides the past while the room is open: the refusal says nothing, and the room is read again from the line', async () => {
  const live = room(), before = live.dialog(), open = opened(before); await open.show()
  assert.equal(open.history.snapshot.messages.length, 2)
  open.listens[0]!.state('error', refused()); await tick()
  assert.equal(open.history.snapshot.status, 'ready', 'no error on the screen'); assert.equal(live.changes(), 1)
  assert.deepEqual(live.dialog().cutoff, line, 'the list draws the line, so the session opens the room again')
  live.say({ visible: false }); assert.deepEqual(live.dialog().cutoff, line)
  live.say({ visible: false, marked: true, version: 2 }); assert.deepEqual(live.dialog().cutoff, line)
  live.say({ marked: true, version: 2 }); assert.deepEqual(live.dialog().cutoff, line)
  live.say({ version: 3 }); assert.equal(live.dialog().cutoff, null, 'shown again: all of it, at once')
  open.history.close()
})
test('two questions refused at once are each let go, and the room is read again once', async () => {
  const live = room(), open = opened(live.dialog(), async () => { throw refused() }); await open.show()
  const day = open.history.dateTarget(base * 1000).then(() => null, error => error)
  open.listens[0]!.state('error', refused()); await day; await tick()
  assert.equal(open.history.snapshot.status, 'ready'); assert.equal(live.changes(), 1)
  const search = new MessageSearch('s', live.dialog().cutoff ? { ...live.dialog(), cutoff: null, subscribed: { ...live.dialog().subscribed!, drawn: false } } : live.dialog(), 'x', open.reader, () => {}, () => 1)
  const found = await (search as unknown as { start?(): Promise<unknown>; more(): Promise<{ status: string }> }).more(); assert.notEqual(found.status, 'error')
  open.history.close(); search.close()
})
test('a refusal of a question asked with the line, or from a later moment, is the room\'s own; so is one of its owner', async () => {
  for (const state of [{ visible: false }, { cleared: base + 8 }, { owner: me }, { admin: true }, { subscribed: false }]) {
    const live = room(state), open = opened(live.dialog()); open.listens[0]!.state('error', refused()); await tick()
    assert.deepEqual([open.history.snapshot.status, live.changes()], ['error', 0], JSON.stringify(state)); open.history.close()
  }
  const live = room(), open = opened(live.dialog()); open.listens[0]!.state('error', new ReadFailure('network', 'UNAVAILABLE')); await tick()
  assert.deepEqual([open.history.snapshot.status, live.changes()], ['error', 0]); open.history.close()
})
test('an open room whose document has moved on since still gets its line, and a refusal the server no longer means is over with the next version', async () => {
  const live = room(), open = opened(live.dialog()); await open.show()
  live.say({ version: 7 }); assert.equal(live.dialog().cutoff, null)
  open.listens[0]!.state('error', refused()); await tick(); assert.deepEqual(live.dialog().cutoff, line)
  live.say({ version: 8 }); assert.equal(live.dialog().cutoff, null); open.history.close()
})
test('a message asked for by its id from before the line is one that is not there, and takes no other with it', async () => {
  for (const state of [{ visible: false }, {}]) {
    const live = room(state), dialog = live.dialog(), signal = new AbortController().signal, shown: string[][] = [], states: string[] = []
    const reader = { getDocument: async (name: string) => { if (name === path('m1')) throw refused(); return null }, watch: (target: { documents: { documents: string[] } }, _s: AbortSignal, events: WatchEvents) => { const names = target.documents.documents
      queueMicrotask(() => { if (names.includes(path('m1'))) events.state('error', refused()); else { events.snapshot(new Map(names.map(name => [name, doc(9)]))); events.state('ready') } }); return () => {} } } as unknown as FirestoreReader
    assert.equal(await readMessage(reader, dialog, 'm1', signal), null)
    watchMessages(reader, dialog, [path('m1'), path('m9')], signal, { snapshot: rows => { shown.push([...rows.keys()]) }, state: state => { states.push(state) } }, 2); await tick()
    assert.deepEqual([shown, states], [[[path('m9')]], ['ready']]); assert.deepEqual(live.dialog().cutoff, line)
  }
})
test('the newest message a clear goes up to is looked for from the line on', async () => {
  const session = AccountSession.prototype as unknown as { historyClearSession(this: unknown, auth: unknown): HistoryClearSession }, wheres: unknown[] = []
  const query = mock.method(FirestoreReader.prototype, 'query', async (_parent: string, asks: { where: unknown }) => { wheres.push(asks.where); return [doc(9)] })
  try {
    for (const state of [{ visible: false }, {}]) await session.historyClearSession.call({ held: { newest: async () => null }, hiddenChats: { joinLine: () => null }, index: new Map([[chat, room(state).dialog()]]) }, { signal: new AbortController().signal } as never)
      .newest(chat, { seconds: base + 9, nanoseconds: 0 }, new AbortController().signal, true)
    assert.deepEqual(wheres.map(where => Object.keys(where as object)), [['compositeFilter'], ['fieldFilter']])
  } finally { query.mock.restore() }
})
