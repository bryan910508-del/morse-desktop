import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mock, test } from 'node:test'
import { heldMessage, HeldMessages, noticeStay, takeHeldLine } from '../../src/main/accounts/held-messages'
import { decodeHistoryClears, HiddenChats, withLocalDeletion } from '../../src/main/accounts/hidden-chats'
import { ChatListTops } from '../../src/main/accounts/chat-list-tops'
import { ChatTopNotices, chatTopsOf } from '../../src/main/accounts/chat-top-notices'
import { AccountSession } from '../../src/main/accounts/session'
import { AccountNotifications } from '../../src/main/messaging/notifications'
import { FirestoreReader, type WatchEvents } from '../../src/main/network/firestore-rpc'
import { decodeDialog, decodeMessage, documents, ReadFailure, type FirestoreDocument, type HeldRoom, type ReadDialog } from '../../src/main/network/firestore-values'
import { defaultPreferences, type ChatMessage, type HistorySnapshot } from '../../src/shared/model'
import type { HistoryClearSession } from '../../src/main/accounts/history-clears'
import type { NotificationContent } from '../../src/main/messaging/notifications'

// The review of #906 (12-24, nine findings): what a person would see otherwise in a room whose messages are kept for them alone.
const time = (seconds: number) => ({ timestampValue: { seconds: String(seconds), nanos: 0 } }), text = (stringValue: string) => ({ stringValue }), signal = new AbortController().signal
const message = (place: 'messages' | 'senderOnly', id: string, at: number, more: Record<string, unknown> = {}): FirestoreDocument => ({ name: `${documents}/chats/c1/${place}/${id}`, updateTime: { seconds: String(at), nanos: 0 },
  fields: { senderId: text('me'), text: text(id), type: text('text'), status: text('sent'), createdAt: time(at), ...more } } as unknown as FirestoreDocument)
const held = (id: string, at: number, more: Record<string, unknown> = {}): FirestoreDocument => message('senderOnly', id, at, more)
const room = (fields: Record<string, unknown>, at = 50): FirestoreDocument => ({ name: `${documents}/chats/c1`, updateTime: { seconds: '1', nanos: 0 }, createTime: { seconds: '1', nanos: 0 },
  fields: { type: text('direct'), createdBy: text('me'), participantUids: { arrayValue: { values: [text('me'), text('you')] } }, lastMessage: text(''), createdAt: time(50), lastMessageAt: time(at), ...fields } } as unknown as FirestoreDocument)
const written = (id: string, at: number): FirestoreDocument => room({ lastMessage: text(id), lastMessageType: text('text'), lastMessageId: text(id), lastSenderId: text('me') }, at)
function store() {
  let events!: WatchEvents; const heard: string[][] = []
  const all = new HeldMessages('me', { signal } as never, () => {}, chats => heard.push(chats), undefined, () => ({ watch: (_t: never, _s: never, given: WatchEvents) => { events = given; return () => {} }, close: () => {} }) as never)
  return { all, heard, say: (...docs: FirestoreDocument[]): void => { all.resume(); events.snapshot(new Map(docs.map(doc => [doc.name, doc]))) }, fail: (code: 'permission'): void => { all.resume(); events.state('error', new ReadFailure(code)) } }
}
const no = (): boolean => false
const session = AccountSession.prototype as unknown as { historyClearSession(this: unknown, auth: unknown): HistoryClearSession; deletedChatListMessage(this: unknown, chatId: string, snapshot: HistorySnapshot, id: string): void
  heldGone(this: unknown, chatId: string, id: string): boolean; unlistedDirects(this: unknown): { chatId: string }[] }

test('① clearing a room reaches the newest of all this account has there, kept for it alone or not; one from before the last clear, or after what was seen, is not it', async () => {
  const asked: string[] = []; let own: FirestoreDocument | null = null, kept: FirestoreDocument[] | ReadFailure = []
  const query = mock.method(FirestoreReader.prototype, 'query', async (_parent: string, asks: { from: { collectionId: string }[] }) => {
    asked.push(asks.from[0]!.collectionId); if (asks.from[0]!.collectionId === 'messages') return own ? [own] : []
    if (kept instanceof ReadFailure) throw kept; return kept
  })
  try {
    const newest = async (from: ReturnType<typeof store>, seen: number, cutoff: number | null = null, mine = false): Promise<string | undefined> => (await session.historyClearSession.call({ held: from.all, hiddenChats: { joinLine: () => null },
      index: new Map([['c1', { cutoff: cutoff === null ? null : { seconds: cutoff, nanoseconds: 0, id: '' } }]]) }, { signal } as never).newest('c1', { seconds: seen, nanoseconds: 0 }, signal, mine))?.id
    const known = store(); known.say(held('h1', 40), held('h2', 60), held('h3', 90))
    assert.equal(await newest(known, 60), 'h2', 'a room with nothing else'); own = message('messages', 's', 50); assert.equal(await newest(known, 60), 'h2'); assert.equal(await newest(known, 45), 's', 'the room’s own when that is the later of the two')
    own = null; assert.equal(await newest(known, 60, 70), undefined); assert.equal(await newest(known, 60, 70, true), 'h2', 'a clear for me looks past its own boundary'); assert.ok(!asked.includes('senderOnly'), 'nothing is read for it')
    // Not said yet: it is read.
    const early = store(); kept = [held('h1', 40), held('h2', 60)]; assert.equal(await newest(early, 60), 'h2'); assert.ok(asked.includes('senderOnly'))
    kept = new ReadFailure('permission'); own = message('messages', 's', 50); assert.equal(await newest(early, 60), 's', 'a server that has none of this yet'); kept = new ReadFailure('network'); await assert.rejects(newest(early, 60), 'not known is not «none»')
  } finally { query.mock.restore() }
})

test('② a 1:1 whose messages went is found by its name whoever made it; one nobody has written in only by who made it, cleared or not', () => {
  const found = (fields: Record<string, unknown>, at = 50): boolean => session.unlistedDirects.call({ closed: false, locked: false, list: [], profile: { uid: 'me' }, index: new Map([['c1', decodeDialog(room({ createdBy: text('you'), ...fields }, at), 'me')]]) }).length === 1
  assert.equal(found({ lastMessageId: text('') }), true, 'emptied'); assert.equal(found({ lastMessageId: text(''), historyRevokedAt: time(60) }), true, 'cleared')
  assert.equal(found({ historyRevokedAt: time(60) }, 58), true, 'cleared by a server from before the field'); assert.equal(found({}), false); assert.equal(found({ createdBy: text('me') }), true)
  assert.equal(found({ historyRevokedAt: time(60) }), false, 'the other side cleared what only they had there')
})

test('③ ⑤ what was held stands through a rest and a refusal, and the list’s first look waits for the first answer, whatever it is', () => {
  const one = store(); assert.equal(one.all.told, false); one.fail('permission'); assert.equal(one.all.told, true); assert.equal(one.all.known, true)
  const two = store(); two.say(held('h1', 40)); two.all.pause(); assert.ok(two.all.has('c1', 'h1')); assert.equal(two.all.told, true); two.all.close(); assert.equal(two.all.has('c1', 'h1'), false)
  const source = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(source, /new FirstList\(\(\) => this\.clearsKnown && this\.inquiryRows\.known && this\.held\.told,/); assert.match(source, /this\.held\.settled = \(\) => \{ if \(!this\.closed\) \{ this\.firstList\.answered\(\); this\.draftReply\.heldSettled\(\) \} \}/)
  assert.match(source, /this\.inquiryRows\.resume\(\)\n\s*this\.held\.resume\(\)\n\s*const observe/, 'beside the chats')
})

// The row as the list builds it: the room document's line, this device's own over it, then the newest kept for this account.
function list(doc: FirestoreDocument, from: ReturnType<typeof store>) {
  const tops = new ChatListTops(), account = { held: from.all, chatListTops: tops, goneHeld: new Set<string>(), hiddenMessages: { has: no }, chatsCurrent: true, pinsCurrent: true, rebuilt: 0, rebuild() { this.rebuilt++ }, events: { changed: () => {} }, profile: { uid: 'me' }, heldGone: session.heldGone }
  const row = (now = doc) => { const value = decodeDialog(now, 'me'); tops.apply(value.summary); value.held = from.all.room('c1'); const line = takeHeldLine(value, id => account.heldGone('c1', id)); return { line: value.summary.preview, at: value.summary.top?.seconds, listed: !value.unwritten || line !== null, ends: line?.ends ?? null } }
  const press = (id: string, ...shown: FirestoreDocument[]): void => {
    const dialog = decodeDialog(doc, 'me'), messages = shown.map(one => { const mine = heldMessage(one, 'me'); return { ...decodeMessage(mine?.doc ?? one, dialog)!, ...(mine ? { held: true as const } : {}) } })
    session.deletedChatListMessage.call(account, 'c1', { status: 'ready', newerAvailable: false, hasMore: false, messages } as unknown as HistorySnapshot, id)
  }
  return { row, press, account }
}

test('④ deleting the last ones kept takes the row back past all of them at once, and leaves no line of its own behind', () => {
  const s = message('messages', 's', 50), h1 = held('h1', 60), h2 = held('h2', 70), from = store(); from.say(h1, h2)
  const { row, press, account } = list(written('s', 50), from); assert.equal(row().line, 'h2')
  press('h2', s, h1, h2); assert.deepEqual([row().line, row().at], ['h1', 60], 'at the press'); from.say(h1); assert.equal(row().line, 'h1'); from.say(); assert.deepEqual([row().line, row().at], ['s', 50], 'h1 deleted elsewhere, or ended')
  from.say(h1, h2); account.goneHeld.clear(); press('h2', s, h1, h2); press('h1', s, h1, h2); assert.equal(row().line, 's', 'both at once'); from.say(); assert.equal(row().line, 's')
  const only = store(); only.say(h1); const bare = list(room({}), only); assert.equal(bare.row().listed, true); bare.press('h1', h1); assert.deepEqual([bare.row().line, bare.row().listed], ['', false], 'a room with nothing left is no row')
})

test('④ an ordinary one deleted leaves the newest left of either kind; one that ends takes its line with it', () => {
  const now = Math.floor(Date.now() / 1000), s1 = message('messages', 's1', 40), h = held('h', 45), s2 = message('messages', 's2', 50), from = store(); from.say(h)
  const both = list(written('s2', 50), from); assert.equal(both.row().line, 's2'); both.press('s2', s1, h, s2); assert.deepEqual([both.row().line, both.row().at], ['h', 45])
  from.say(); assert.equal(both.row().line, 's1', 'and under it the room’s own'); from.say(h)
  const last = list(written('s2', 50), from); last.row(); last.press('s2', h, s2); assert.equal(last.row().line, 'h', 'nothing else in the room')
  from.say(held('h', 60, { deleteAt: time(now + 500) })); assert.equal(both.row().ends, (now + 500) * 1000)
})

test('⑥ an own message sent at its time is announced where it is kept, followed there, and an old one is not announced at the start', async () => {
  const from = store(); from.say(held('h1', 1750000050)); const dialog = decodeDialog(written('s', 1750000000), 'me'); dialog.held = from.all.room('c1')
  const shown: NotificationContent[] = [], gone: string[] = []; let events: WatchEvents | null = null
  const reader = { query: async () => [], watch: (_t: unknown, _s: unknown, given: WatchEvents) => { events = given; return () => {} }, getDocument: async (name: string) => ({ name, fields: { state: { stringValue: 'sent' }, reason: { stringValue: 'accepted' } } }) } as unknown as FirestoreReader
  const notices = new AccountNotifications('me', signal, () => ({ ready: true, reader, dialogs: new Map([['c1', dialog]]) }), { preferences: () => defaultPreferences, locked: () => false, foreground: () => false, appActive: () => false,
    show: content => { shown.push(content); return () => {} }, open: () => {}, report: () => {}, withdrawn: reason => { gone.push(reason) } }, async () => true)
  notices.receive({ chatId: 'c1', id: 'h1' } as never); const until = Date.now() + 20_000; while (!events && Date.now() < until) await new Promise(resolve => setTimeout(resolve, 5))
  assert.equal(shown.length, 1); events!.snapshot(new Map()); assert.deepEqual(gone, [], 'the room’s own messages do not have it'); from.say(); assert.deepEqual(gone, ['watch:gone']); await notices.close()

  const hinted: string[] = [], tops = new ChatTopNotices(top => hinted.push(top.messageId!), () => 1750000500_000), row = (docs: FirestoreDocument[]): void => {
    from.say(...docs); const value: ReadDialog = decodeDialog(written('s', 1750000000), 'me'); value.held = from.all.room('c1'); takeHeldLine(value, no); tops.observe(chatTopsOf([written('s', 1750000000)], new Map([['c1', value]])))
  }
  row([]); row([held('old', 1750000400)]); assert.deepEqual(hinted, [], 'heard after the first look'); row([held('old', 1750000400), held('new', 1750000600)]); assert.deepEqual(hinted, ['new'])
})

test('⑦ a reaction shown at once gives way when what is kept of this account’s own changes, though the message does not', async () => {
  ;(globalThis as unknown as { window: unknown }).window = { morse: { mutateMessage: async () => {} } }
  const { overlayMessage, reconcileMessages, toggleReaction } = await import('../../src/renderer/src/history/message-overlay')
  const of = (ownReactions?: string, emoji: string[] = []): ChatMessage => ({ id: 'm1', chatId: 'c1', senderId: 'you', text: 'x', version: 'v1', reactions: emoji.map(one => ({ emoji: one, count: 1, selected: true })), ...(ownReactions ? { ownReactions } : {}) }) as unknown as ChatMessage
  const seen = (one: ChatMessage): string[] => overlayMessage('me', one)!.reactions.map(reaction => reaction.emoji)
  await toggleReaction('me', of(), '❤️'); assert.deepEqual(seen(of()), ['❤️'], 'at once'); reconcileMessages('me', 'c1', [of()]); assert.deepEqual(seen(of()), ['❤️'])
  assert.deepEqual(seen(of('1', ['❤️'])), ['❤️']); reconcileMessages('me', 'c1', [of('1', ['❤️'])]); assert.deepEqual(seen(of('2')), [], 'taken back on the phone')
  await toggleReaction('me', of('2'), '👍'); assert.deepEqual(seen(of('2')), ['👍']); assert.deepEqual(seen(of('3', ['👍'])), ['👍'])
})

test('⑧ the row of a kept message has the words the room document would give it, for every kind', () => {
  const parts = { arrayValue: { values: [text('https://a/1'), text('https://a/2'), text('https://a/3')] } }
  // The server's own words (functions morse-message-preview.js lastMessagePreview · lastMessageType).
  const kinds: [string, string, Record<string, unknown>][] = [['text', 'hello', { text: text('hello') }], ['image', '📷 Photo', { imageURLs: parts, text: text('') }], ['image', '📷 Photo', { imageURL: text('https://a/1'), text: text('') }], ['video', '🎬 Video', { text: text('') }],
    ['video', '📹 Video message', { text: text(''), isCircleVideo: { booleanValue: true } }], ['voice', '🎤 Voice message', { text: text('') }], ['sticker', 'Sticker', { text: text('') }], ['location', 'Location', { text: text('1,2') }], ['file', 'a.pdf', { fileName: text('a.pdf'), text: text('') }],
    ['file', '📎 File', { text: text('') }], ['event', '📅 Dinner', { eventTitle: text('Dinner'), text: text('Dinner on Friday') }], ['event', 'Event', { text: text('') }], ['contact', 'Contact', { text: text('') }], ['poll', 'Where?', { pollQuestion: text('Where?'), text: text('') }]]
  for (const [type, line, fields] of kinds) {
    const from = store(); from.say(held('h1', 60, { type: text(type), ...fields })); const mine = decodeDialog(written('s', 50), 'me'); mine.held = from.all.room('c1') as HeldRoom; assert.ok(takeHeldLine(mine, no), type)
    assert.equal(mine.summary.preview, decodeDialog(room({ lastMessage: text(line), lastMessageType: text(type), lastMessageId: text('h1') }, 60), 'me').summary.preview, `${type} «${line}»`)
  }
})

test('the auto-delete line that goes over to the room’s own messages is there throughout; any other one goes at once', () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const from = store(), line = held('autodel_1', 60), ids = (): string[] => from.all.of('c1').map(doc => doc.name.split('/').at(-1)!)
    from.say(line, held('h1', 61)); from.say(); assert.deepEqual(ids(), ['autodel_1']); from.say(); mock.timers.tick(noticeStay - 1); assert.deepEqual(ids(), ['autodel_1']); mock.timers.tick(1); assert.deepEqual(ids(), []); assert.equal(from.heard.length, 3)
    from.say(line); from.say(); from.say(line); mock.timers.tick(noticeStay * 2); assert.deepEqual(ids(), ['autodel_1'], 'one that came back stays'); from.say(); from.all.close(); mock.timers.tick(noticeStay)
  } finally { mock.timers.reset() }
})

// Review 12-25 (Android's finding): with somebody who has not blocked this account the next message brings such a chat back everywhere.
test('a chat deleted for me is in the list again once a message kept for this account alone came after it, here and on a device that only has the server’s word', async () => {
  const boundary = (at: number): FirestoreDocument => ({ name: `${documents}/users/me/historyClears/chat_c1`, updateTime: { seconds: '1', nanos: 0 }, fields: { kind: text('chat'), roomId: text('c1'), cutoff: time(at), removeRow: { booleanValue: true } } } as unknown as FirestoreDocument)
  const other = new HiddenChats((async () => []) as never, () => {}); other.setServer(decodeHistoryClears([boundary(50)], 'me').chats)
  const here = new HiddenChats((async () => []) as never, () => {}); await here.hide('c1', { seconds: 50, nanoseconds: 0, id: 'm1' })
  for (const hidden of [other, here]) {
    // The steps of the list's rebuild, in its order (held below).
    const row = (doc: FirestoreDocument, ...mine: FirestoreDocument[]): [boolean, string] => { const from = store(), value = decodeDialog(doc, 'me'); from.say(...mine); value.held = from.all.room('c1') as HeldRoom
      takeHeldLine(value, no); withLocalDeletion(value, hidden.cutoff('c1')); return [!hidden.hides(value.summary), value.summary.preview] }
    assert.deepEqual(row(written('m1', 50))[0], false); assert.deepEqual(row(written('m1', 50), held('h0', 40))[0], false, 'one from before it was deleted'); assert.deepEqual(row(written('m1', 50), held('h0', 40), held('h1', 60)), [true, 'h1'])
    assert.deepEqual(row(room({}, 45), held('h1', 60)), [true, 'h1'], 'a room nobody else has written in'); assert.deepEqual(row(written('m2', 60)), [true, 'm2'], 'as an ordinary one does')
  }
  const source = readFileSync('src/main/accounts/session.ts', 'utf8'), places = ['const heldLine = takeHeldLine(value,', 'withLocalDeletion(value, this.hiddenChats.cutoff(value.summary.id))', '!this.hiddenChats.hides(summary)'].map(step => source.indexOf(step))
  assert.ok(places[0]! > 0 && places[0]! < places[1]! && places[1]! < places[2]!, 'the kept message is counted before the row is judged')
})
