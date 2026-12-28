import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mock, test } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import { readHeld } from '../../src/main/accounts/held-messages'
import { PinnedMessages } from '../../src/main/accounts/pinned-messages'
import { ReplyContext } from '../../src/main/accounts/reply-context'
import { AccountSession } from '../../src/main/accounts/session'
import { MessageActions } from '../../src/main/messaging/message-actions'
import { forwardOriginsGone, OutboxPump, revokeCancelledSend, sentKeptMs, type CancelledSendReader } from '../../src/main/messaging/outbox'
import { textDigest } from '../../src/main/messaging/text-identity'
import { MessageMutationFailure } from '../../src/main/network/contracts'
import type { WatchEvents } from '../../src/main/network/firestore-rpc'
import { decodeMessage, documents, ReadFailure, type FirestoreDocument, type ReadDialog } from '../../src/main/network/firestore-values'
import { executeMessageAction } from '../../src/main/storage/message-action-table'
import type { StoredMessageAction } from '../../src/main/storage/message-action-protocol'
import { executeMessageBookmark, type MessageBookmarkCommand } from '../../src/main/storage/message-bookmark-table'

// #906 (contracts/blocked-peer-answer-draft.md, 계약 2 §3; handoff/906-held-shape.md §4): what is written of a message the server keeps for this account
// alone goes where it is kept — never into the room, which the other side reads — and ends as it does for any other message.
const me = 'me', you = 'you', chatId = 'c1', signal = new AbortController().signal
const held = (id: string, more: Record<string, unknown> = {}, sender = me): FirestoreDocument => ({ name: `${documents}/chats/${chatId}/senderOnly/${id}`, createTime: { seconds: '5', nanos: 0 }, updateTime: { seconds: '5', nanos: 0 },
  fields: { senderId: { stringValue: sender }, text: { stringValue: '한 말' }, type: { stringValue: 'text' }, status: { stringValue: 'sent' }, createdAt: { timestampValue: { seconds: '1790000000', nanos: 0 } }, ...more } } as unknown as FirestoreDocument)
const named = (doc: FirestoreDocument): FirestoreDocument => ({ ...doc, name: doc.name.replace('/senderOnly/', '/messages/') })
const dialog = { accountUid: me, participantNames: {}, cutoff: null, summary: { id: chatId, kind: 'direct', participantUids: [me, you] } } as unknown as ReadDialog
const settle = async (): Promise<void> => { for (let i = 0; i < 10; i++) await new Promise(resolve => setTimeout(resolve, 2)) }
const until = async (done: () => boolean): Promise<void> => { const end = Date.now() + 20_000; while (!done() && Date.now() < end) await new Promise(resolve => setTimeout(resolve, 2)); assert.ok(done(), 'in time') }

function actions(kept: FirestoreDocument | null, refused = false) {
  const db = new Database(':memory:')
  db.exec(`CREATE TABLE message_actions (sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, chat_id TEXT NOT NULL, message_id TEXT NOT NULL, digest TEXT NOT NULL, payload TEXT, state TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '');
    CREATE UNIQUE INDEX action_pending ON message_actions(chat_id,message_id) WHERE state IN ('queued','uncertain');`)
  const calls: string[] = [], server = { kept }
  const reader = { query: async (_parent: string, query: { from: { collectionId: string }[] }) => {
    const from = query.from[0]!.collectionId; calls.push(`read ${from}`)
    if (from !== 'senderOnly') return []
    if (refused) throw new ReadFailure('permission')
    return server.kept ? [server.kept] : []
  },
    editText: async (doc: FirestoreDocument, text: string) => { calls.push(`edit ${doc.name.slice(documents.length)} ${text}`) },
    deleteMessage: async () => { calls.push('room delete') }, deleteHeld: async (chat: string, id: string) => { calls.push(`delete held ${chat}/${id}`); server.kept = null } }
  const queue = new MessageActions(me, { signal, sender: { ready: true } } as never, (async (command: never) => executeMessageAction(db, command)) as never,
    (() => ({ ready: true, reader, dialogs: new Map([[chatId, dialog]]) })) as never, () => {})
  const rows = (): StoredMessageAction[] => executeMessageAction(db, { kind: 'action-list' }) as StoredMessageAction[]
  return { queue, calls, rows }
}

test('an edit and a delete of a held message are written where it is kept, with nothing left in the room and no word of it', async () => {
  const doc = held('m1'), message = decodeMessage(named(doc), dialog)!
  const edit = actions(doc); await edit.queue.enqueue(chatId, { id: 'a1', messageId: 'm1', version: message.version, kind: 'edit', text: '고친 말' }, message); await until(() => edit.rows().length === 0)
  assert.deepEqual(edit.calls, ['read messages', 'read senderOnly', 'edit /chats/c1/senderOnly/m1 고친 말']); await edit.queue.close()
  const gone = actions(doc); await gone.queue.enqueue(chatId, { id: 'a2', messageId: 'm1', version: message.version, kind: 'delete' }, message); await until(() => gone.rows().length === 0)
  assert.deepEqual(gone.calls, ['read messages', 'read senderOnly', 'delete held c1/m1']); await gone.queue.close()
})

test('one that is gone already, or a server that has none of this yet: the action ends quietly, as for a message that is gone', async () => {
  const message = decodeMessage(named(held('m1')), dialog)!
  for (const refused of [false, true]) {
    const a = actions(null, refused); await a.queue.enqueue(chatId, { id: 'a1', messageId: 'm1', version: message.version, kind: 'delete' }, message); await until(() => a.rows().length === 0)
    assert.deepEqual(a.calls, ['read messages', 'read senderOnly']); await a.queue.close()
  }
})

test('a held message is read alone and only as this account’s; a read that failed is not «none»', async () => {
  const say = (answer: FirestoreDocument[] | Error) => ({ query: async () => { if (answer instanceof Error) throw answer; return answer } }) as never
  assert.equal((await readHeld(say([held('m1')]), me, chatId, 'm1', signal))?.name, `${documents}/chats/c1/senderOnly/m1`)
  for (const other of [[], [held('m2')], [held('m1', {}, you)], [held('m1', { kind: { stringValue: 'reactions' } })], new ReadFailure('permission')]) assert.equal(await readHeld(say(other), me, chatId, 'm1', signal), null)
  await assert.rejects(readHeld(say(new ReadFailure('network')), me, chatId, 'm1', signal))
})

function cancelled(script: { held: (FirestoreDocument | null)[]; marker?: boolean }) {
  const calls: string[] = []
  const reader: CancelledSendReader = {
    getDocument: async path => path.includes('/revokedForAll/') && script.marker ? held('m1') : null,
    query: (async () => { const doc = script.held.shift(); return doc ? [doc] : [] }) as never,
    revokeSend: async () => { calls.push('marker') }, deleteMessages: async () => { calls.push('room delete') }, deleteHeld: async (chat, id) => { calls.push(`delete held ${chat}/${id}`) } }
  return { reader, calls }
}
test('a send cancelled after the server took and kept it is taken away there, with no marker in the room; one kept just after the marker too', async () => {
  const kept = cancelled({ held: [held('m1')] }); await revokeCancelledSend(kept.reader, chatId, 'm1', me, signal); assert.deepEqual(kept.calls, ['delete held c1/m1'])
  const late = cancelled({ held: [null, held('m1')] }); await revokeCancelledSend(late.reader, chatId, 'm1', me, signal); assert.deepEqual(late.calls, ['marker', 'delete held c1/m1'])
  const none = cancelled({ held: [null, null] }); await revokeCancelledSend(none.reader, chatId, 'm1', me, signal); assert.deepEqual(none.calls, ['marker'])
})

test('a forward of a held message has its original; one that is nowhere is gone, and a held one is asked for only in a chat', async () => {
  const asked: string[] = [], ask = (doc: FirestoreDocument | null) => async (room: string, id: string) => { asked.push(`${room}/${id}`); return doc }
  const origin = { kind: 'chat' as const, roomId: chatId, messageId: 'm1' }
  assert.equal(await forwardOriginsGone([origin], async () => null, ask(held('m1'))), false); assert.equal(await forwardOriginsGone([origin], async () => null, ask(null)), true)
  assert.equal(await forwardOriginsGone([{ ...origin, kind: 'channel' }], async () => null, ask(held('m1'))), true); assert.deepEqual(asked, ['c1/m1', 'c1/m1'])
})

const wire = { id: 'm1', chatId, type: 'text', text: '한 말' } as never
const pump = OutboxPump.prototype as unknown as { reconcile(this: unknown, intent: unknown, signal: AbortSignal): Promise<string>; keepSent(this: unknown, row: unknown): void }
test('the answer to a send was lost: one the server kept is found, and so sent, once', async () => {
  const look = async (doc: FirestoreDocument | Error | null) => {
    const said: unknown[] = [], keeps: string[] = []
    const reader = { query: async (_: string, query: { from: { collectionId: string }[] }) => { if (query.from[0]!.collectionId !== 'senderOnly' || !doc) return []; if (doc instanceof Error) throw doc; return [doc] } }
    const outcome = await pump.reconcile.call({ uid: me, context: () => ({ reader }), active: () => true, eligible: () => true, cancelled: new Set(), keepSent: (row: { id: string }) => keeps.push(row.id),
      store: async (command: { kind: string; state?: string }) => { said.push(command.state ?? command.kind) } }, { id: 'm1', chatId, state: 'uncertain', wire }, signal)
    return { outcome, said, keeps }
  }
  assert.deepEqual(await look(held('m1', { payloadDigest: { stringValue: textDigest(wire) } })), { outcome: 'found', said: ['finish'], keeps: ['m1'] })
  assert.deepEqual(await look(held('m1', { payloadDigest: { stringValue: 'other' } })), { outcome: 'conflict', said: ['failed'], keeps: [] })
  assert.deepEqual(await look(null), { outcome: 'missing', said: ['uncertain'], keeps: [] }); assert.deepEqual(await look(new ReadFailure('permission')), { outcome: 'missing', said: ['uncertain'], keeps: [] })
  assert.equal((await look(new ReadFailure('network'))).outcome, 'unavailable', 'not known is not «missing»')
})

test('a sent message stands until it is known where it is: past its minute while what is held is not known, and no longer after', () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const state = { known: false as boolean | undefined, published: 0 }
    const box = { closed: false, shownLast: null, sent: new Map<string, unknown>(), context: () => ({ heldKnown: state.known }), publish: async () => { state.published++ }, keepSent: pump.keepSent }
    box.keepSent({ id: 'm1', chatId }); mock.timers.tick(sentKeptMs); assert.ok(box.sent.has('m1')); mock.timers.tick(sentKeptMs); assert.ok(box.sent.has('m1'))
    state.known = true; mock.timers.tick(sentKeptMs); assert.equal(box.sent.size, 0); assert.equal(state.published, 1)
    box.keepSent({ id: 'm2', chatId }); mock.timers.tick(sentKeptMs); assert.equal(box.sent.size, 0, 'as before')
  } finally { mock.timers.reset() }
})

const bookmarks = () => {
  const db = new Database(':memory:'); db.exec('CREATE TABLE message_bookmarks (chat_id TEXT NOT NULL, message_id TEXT NOT NULL, created_at REAL NOT NULL, scope INTEGER NOT NULL DEFAULT 1, PRIMARY KEY(chat_id, message_id))')
  const run = (command: MessageBookmarkCommand): unknown => executeMessageBookmark(db, command)
  return { run, mine: () => run({ kind: 'bookmarks-read', chatId }), all: () => run({ kind: 'bookmarks-read', chatId, all: true }), rows: () => (db.prepare('SELECT count(*) AS n FROM message_bookmarks').get() as { n: number }).n }
}
test('a pin for everyone kept on this device is beside the one for me, and each comes off alone; an older store’s pins are for me', () => {
  const b = bookmarks(), set = (on: boolean, all?: true): unknown => b.run({ kind: 'bookmark-set', chatId, messageId: 'm1', on, ...(all ? { all } : {}) })
  set(true); assert.deepEqual([b.mine(), b.all()], [['m1'], []]); set(true, true); assert.deepEqual([b.mine(), b.all()], [['m1'], ['m1']])
  set(false); assert.deepEqual([b.mine(), b.all()], [[], ['m1']]); set(false, true); assert.deepEqual([b.mine(), b.all(), b.rows()], [[], [], 0])
  assert.match(readFileSync('src/main/storage/delivery-worker.ts', 'utf8'), /table_info\(message_bookmarks\)[\s\S]{0,120}'scope'[\s\S]{0,80}ADD COLUMN scope INTEGER NOT NULL DEFAULT 1/)
})

test('it is drawn as any other pin for everyone, after the room’s own, and is there when the room is opened again', async () => {
  const b = bookmarks(), room = { ...dialog, summary: { ...dialog.summary, pinnedForAll: ['p1'] } } as unknown as ReadDialog, store = (async (command: MessageBookmarkCommand) => b.run(command)) as never
  const open = async () => { const pins = new PinnedMessages(new AbortController().signal, store, () => {}); pins.bind(room, { watch: () => () => {} } as never); await settle(); return pins }
  const pins = await open(); await pins.setForAllHere(chatId, 'm1', true); assert.ok(pins.forAllHere(chatId, 'm1'))
  const shown = (from: PinnedMessages) => from.snapshot(chatId, 10)!.items.map(item => [item.id, item.forAll, item.forMe]); assert.deepEqual(shown(pins), [['p1', true, false], ['m1', true, false]])
  const again = await open(); assert.deepEqual(shown(again), [['p1', true, false], ['m1', true, false]]); await again.setForAllHere(chatId, 'm1', false); assert.deepEqual(shown(again), [['p1', true, false]])
})

const session = AccountSession.prototype as unknown as { pinMessage(this: unknown, request: unknown): Promise<string>; dropHiddenHeld(this: unknown): void }
test('pinned for everyone: a held message, and any in a room with someone this account blocked, on this device only; the room is told of the others', async () => {
  const press = async (over: { blocked?: string[]; held?: boolean; pin?: boolean; here?: boolean; room?: string[] }) => {
    const calls: string[] = [], summary = { id: chatId, kind: 'direct', participantUids: [me, you], pinnedForAll: over.room ?? [] }
    const message = { id: 'm1', version: 'v', serverConfirmed: true, system: false, encrypted: false }
    await session.pinMessage.call({ closed: false, locked: false, connection: 'ready', reader: { setPinnedForAll: async (_c: string, _m: string, pin: boolean) => { calls.push(`room ${pin}`) } }, selected: { dialog: { summary }, snapshot: { messages: [message] } },
      index: new Map([[chatId, { summary }]]), profile: { uid: me }, credentials: { signal }, contacts: { blocked: over.blocked ?? [] }, held: { has: () => over.held ?? false }, pinLimit: () => 10,
      pins: { pinned: () => over.pin === false, count: () => 0, forAllHere: () => over.here ?? false, setForAllHere: async (_c: string, _m: string, on: boolean) => { calls.push(`here ${on}`) }, expectForAll: () => {}, forgetExpected: () => {} } },
      { chatId, messageId: 'm1', scope: 'all', pin: over.pin ?? true })
    return calls
  }
  assert.deepEqual(await press({}), ['room true']); assert.deepEqual(await press({ held: true }), ['here true']); assert.deepEqual(await press({ blocked: [you] }), ['here true']); assert.deepEqual(await press({ blocked: ['x'] }), ['room true'])
  assert.deepEqual(await press({ pin: false, here: true }), ['here false']); assert.deepEqual(await press({ pin: false, room: ['m1'] }), ['room false']); assert.deepEqual(await press({ pin: false, here: true, room: ['m1'] }), ['here false', 'room false'])
})

test('«나에게만 삭제» of a held message deletes it where it is kept, once — and again if that did not go', async () => {
  const calls: string[] = []; let fails = true
  const account = { closed: false, locked: false, connection: 'ready' as string, droppedHeld: new Map<string, number>(), credentials: { signal }, held: { all: () => [{ chatId, id: 'm1' }, { chatId, id: 'm2' }] }, hiddenMessages: { has: (_: string, id: string) => id === 'm1' },
    reader: { deleteHeld: async (chat: string, id: string) => { calls.push(`${chat}/${id}`); if (fails) throw new MessageMutationFailure('later') } } }
  const drop = async (): Promise<void> => { session.dropHiddenHeld.call(account); await settle() }
  account.connection = 'offline'; await drop(); assert.deepEqual(calls, []); account.connection = 'ready'
  await drop(); fails = false; await drop(); assert.deepEqual(calls, ['c1/m1'], 'one that did not go is not asked for at every change'); const clock = mock.method(Date, 'now', () => Number.MAX_SAFE_INTEGER)
  try { await drop(); await drop() } finally { clock.mock.restore() }
  assert.deepEqual(calls, ['c1/m1', 'c1/m1'])
  const source = readFileSync('src/main/accounts/session.ts', 'utf8'); assert.equal(source.match(/this\.dropHiddenHeld\(\)/g)?.length, 3, 'at the press, when the connection is back, and when what is held is heard')
})

test('a reply far below the held message it answers has its words', async () => {
  let events!: WatchEvents
  const room = { ...dialog, held: { list: () => [], get: (id: string) => id === 'm1' ? named(held('m1')) : null, reactions: () => null, changed: () => () => {} } } as unknown as ReadDialog
  const replies = new ReplyContext(room, { watch: (_t: unknown, _s: AbortSignal, e: WatchEvents) => { events = e; return () => {} } } as never, signal, () => {})
  replies.setTargets(['m1', 'm9']); events.snapshot(new Map()); events.state('ready')
  assert.deepEqual([replies.preview('m1').state, replies.preview('m1').text, replies.preview('m9').state], ['ready', '한 말', 'unavailable'])
})

test('a held message is never shown as read', () => {
  assert.match(readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8'), /message\.readEligible && !message\.held && readCovers\(outboxRead, readCursor\(message\.position\)\) \? 'read' : 'sent'/)
})
