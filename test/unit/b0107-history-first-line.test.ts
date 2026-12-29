import assert from 'node:assert/strict'
import { test } from 'node:test'
import { HistoryReader } from '../../src/main/accounts/history-reader'
import type { FirestoreReader, WatchEvents } from '../../src/main/network/firestore-rpc'
import { decodeDialog, documents, type FirestoreDocument, type ReadDialog } from '../../src/main/network/firestore-values'
import type { HistorySnapshot } from '../../src/shared/model'

// #294 first open D (review 18:3x · 18:5x): tdesktop draws a dialog's last message, which the chat list already has,
// before the history arrives (Dialogs::Row → History::lastMessage, history.cpp setLastMessage). A room with nothing
// unread and a plain text line whose words the list has whole draws that line at once, marked stale; the stream's
// document of the same id replaces it — the one message stays one row.
const ts = (seconds: number) => ({ timestampValue: { seconds: String(seconds), nanos: 0 } })
const base = 1_790_000_000
const chat = (fields: Record<string, unknown> = {}, type = 'direct'): FirestoreDocument => ({
  name: `${documents}/chats/c1`, updateTime: { seconds: '5', nanos: 0 }, createTime: { seconds: '1', nanos: 0 },
  fields: { type: { stringValue: type }, participantUids: { arrayValue: { values: ['me', 'peer'].map(stringValue => ({ stringValue })) } },
    lastMessage: { stringValue: '안녕하세요' }, lastMessageType: { stringValue: 'text' }, lastMessageId: { stringValue: 'm5' },
    lastSenderId: { stringValue: 'peer' }, lastMessageAt: ts(base + 5), lastMessageQuoted: { booleanValue: false }, ...fields }
} as unknown as FirestoreDocument)
const message = (index: number): FirestoreDocument => ({
  name: `${documents}/chats/c1/messages/m${index}`, updateTime: { seconds: String(base + 9), nanos: 0 },
  fields: { createdAt: ts(base + index), senderId: { stringValue: 'peer' }, text: { stringValue: index === 5 ? '안녕하세요' : `m${index}` }, type: { stringValue: 'text' }, status: { stringValue: 'sent' } }
} as unknown as FirestoreDocument)
const line = (doc: FirestoreDocument) => (decodeDialog(doc, 'me') as ReadDialog & { topLine?: { id: string; text: string; senderId: string } }).topLine

test('the list gives a room its last line when it is plain text the list has whole', () => {
  assert.deepEqual(line(chat()), { id: 'm5', text: '안녕하세요', senderId: 'peer' })
  // Review 19:1x: a reply's quote or a forward's header would grow the bubble when the stream's document came — the server
  // marks a line that is neither (lastMessageQuoted false); without the mark (a document from before it) nothing is drawn.
  assert.equal(line(chat({ lastMessageQuoted: undefined })), undefined, 'no mark yet: not drawn')
  assert.equal(line(chat({ lastMessageQuoted: { booleanValue: true } })), undefined, 'a reply or a forward')
  assert.equal(line(chat({ lastMessageType: { stringValue: 'image' }, lastMessage: { stringValue: '📷 Photo' } })), undefined, 'not text')
  assert.equal(line(chat({ lastMessageId: undefined })), undefined, 'no message id')
  assert.equal(line(chat({ lastSenderId: undefined })), undefined, 'no sender')
  assert.equal(line(chat({ lastMessage: { stringValue: 'x'.repeat(300) } })), undefined, 'as long as the list cuts — maybe cut')
  assert.equal(line(chat({ lastMessage: { stringValue: 'see https://example.com' } })), undefined, 'a link grows a preview card')
  assert.equal(line(chat({}, 'secret')), undefined, 'secret')
  assert.equal(line(chat({ lastMessageDeleteAt: ts(base + 100) })), undefined, 'a line that expires')
  assert.equal(line(chat({ lastMessage: { stringValue: '__deleted__:m5' } })), undefined, 'deleted')
})

function opened(dialog: ReadDialog) {
  const watches: WatchEvents[] = [], published: HistorySnapshot[] = []
  const reader = { watch: (_t: unknown, _s: AbortSignal, events: WatchEvents) => { watches.push(events); return () => {} }, query: async () => [] } as unknown as FirestoreReader
  let revision = 0
  const history = new HistoryReader(dialog, reader, snapshot => { published.push(snapshot) }, () => ++revision, () => false, () => true, () => [], () => null)
  history.start()
  return { history, published, events: () => watches[0]! }
}
type Stale = HistorySnapshot & { keptStale?: boolean }

test('a room with nothing unread draws the list\'s last line at once, stale; the stream\'s document of its id replaces it, one row', () => {
  const room = opened(decodeDialog(chat(), 'me'))
  const first = room.published.at(-1) as Stale | undefined
  assert.equal(first?.status, 'ready', 'drawn at once')
  assert.deepEqual(first?.messages.map(item => [item.id, item.text, item.senderId]), [['m5', '안녕하세요', 'peer']])
  assert.equal(first?.keptStale, true, 'the window decides nothing on it and reads nothing from it')
  assert.equal(first?.hasMore, false, 'no paging from it')
  room.events().snapshot(new Map([[message(5).name, message(5)]])); room.events().state('ready')
  const live = room.history.snapshot as Stale
  assert.deepEqual(live.messages.map(item => item.id), ['m5'], 'the same id, one row')
  assert.notEqual(live.messages[0]!.version, first!.messages[0]!.version, 'the stream\'s document')
  assert.equal(live.keptStale, undefined)
  room.events().snapshot(new Map([4, 5].map(index => [message(index).name, message(index)])))
  assert.deepEqual(room.history.snapshot.messages.map(item => item.id), ['m4', 'm5'])
  assert.equal(room.history.keep(), null, 'never kept before a snapshot with a token')
})

test('one unread message is the last line and is drawn; nothing is with two, in a marked-unread room, or with the line deleted for me', () => {
  const unread = opened(decodeDialog(chat({ unreadCounts: { mapValue: { fields: { me: { integerValue: '2' } } } } }), 'me'))
  const one = opened(decodeDialog(chat({ unreadCounts: { mapValue: { fields: { me: { integerValue: '1' } } } } }), 'me'))
  assert.deepEqual([one.published.length, one.published[0]?.messages.length, one.published[0]?.keptStale], [1, 1, true], 'stale: nothing is read from it')
  assert.equal(unread.published.length, 0, 'the window waits for the page around the first unread')
  const marked = decodeDialog(chat(), 'me'); marked.summary.markedUnread = true
  assert.equal(opened(marked).published.length, 0)
  const dialog = decodeDialog(chat(), 'me')
  const reader = { watch: () => () => {}, query: async () => [] } as unknown as FirestoreReader
  const published: HistorySnapshot[] = []
  new HistoryReader(dialog, reader, snapshot => { published.push(snapshot) }, () => 1, id => id === 'm5', () => true, () => [], () => null).start()
  assert.equal(published.length, 0, 'hidden for me')
})
