import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import { ChannelInquiries } from '../../src/main/accounts/channel-inquiries'
import { heldEdit, HeldMessages, takeOwnWords, watchMessages } from '../../src/main/accounts/held-messages'
import { HistoryReader } from '../../src/main/accounts/history-reader'
import { switchRead } from '../../src/main/accounts/forward-media-share'
import { MessageActions } from '../../src/main/messaging/message-actions'
import { FloodWaited, MessageMutationFailure, NotEmitted } from '../../src/main/network/contracts'
import { FirestoreReader, type WatchEvents } from '../../src/main/network/firestore-rpc'
import { decodeMessage, documents, ReadFailure, type FirestoreDocument, type HeldRoom, type ReadDialog } from '../../src/main/network/firestore-values'
import { editMessageText, wordsDigest } from '../../src/main/network/message-edit-api'
import { SocketMessageTransport } from '../../src/main/network/socket-transport'
import type { StoredMessageAction } from '../../src/main/storage/message-action-protocol'
import { executeMessageAction } from '../../src/main/storage/message-action-table'
import { deleteMessage, editMessage, overlayMessage, reconcileActions, reconcileMessages } from '../../src/renderer/src/history/message-overlay'
import { messageContent } from '../../src/shared/message-content'
import type { ChatMessage } from '../../src/shared/model'

// #414 (contracts/414-edit-command.md): an edit as one command; #906 (contracts/blocked-peer-answer-draft.md §10): an edit of a message both read, made after
// the other side blocked this account, is kept for this account alone and shown over the message.
const me = 'me', you = 'you', chatId = 'c1', signal = new AbortController().signal, text = (value: string) => ({ stringValue: value })
const time = (seconds: number) => ({ timestampValue: { seconds: String(1_790_000_000 + seconds), nanos: 0 } })
const doc = (id: string, words: string, more: Record<string, unknown> = {}, moved = 1): FirestoreDocument => ({ name: `${documents}/chats/${chatId}/messages/${id}`, createTime: { seconds: '1', nanos: 0 }, updateTime: { seconds: '1', nanos: moved },
  fields: { senderId: text(me), text: text(words), type: text('text'), status: text('sent'), createdAt: time(0), ...more } } as unknown as FirestoreDocument)
const kept = (id: string, words: string, at: number, more: Record<string, unknown> = {}): FirestoreDocument => ({ name: `${documents}/chats/${chatId}/senderOnly/edit_${me}_${id}`, updateTime: { seconds: '9', nanos: at },
  fields: { kind: text('edit'), chatId: text(chatId), messageId: text(id), senderId: text(me), text: text(words), isEdited: { booleanValue: true }, editedAt: time(at), clientRevision: text(`rev${at}`), createdAt: time(0), ...more } } as unknown as FirestoreDocument)
const roomWith = (...edits: FirestoreDocument[]): HeldRoom => ({ list: () => [], get: () => null, reactions: () => null, changed: () => () => {},
  edit: id => edits.map(item => heldEdit(item, me)).find(item => item?.messageId === id) ?? null, known: () => true })
const dialogWith = (held?: HeldRoom, summary: Record<string, unknown> = {}): ReadDialog => ({ accountUid: me, participantNames: {}, cutoff: null, ...(held ? { held } : {}),
  summary: { id: chatId, version: '1:0', kind: 'direct', title: 'you', participantUids: [me, you], preview: '', unreadCount: 0, markedUnread: false, readPositions: {}, readSync: { status: 'ready' }, pinned: false, pinVersion: '', muted: false, archived: false, top: null, ...summary } } as unknown as ReadDialog)
const until = async (done: () => boolean): Promise<void> => { const end = Date.now() + 20_000; while (!done() && Date.now() < end) await new Promise(resolve => setTimeout(resolve, 2)); assert.ok(done(), 'in time') }

test('the words kept for this account are what it reads; the message has its own again once it was given newer ones', () => {
  const read = (message: FirestoreDocument, ...edits: FirestoreDocument[]) => { const value = decodeMessage(message, dialogWith(roomWith(...edits)))!; return [value.text, value.edited] }
  assert.deepEqual(read(doc('m1', 'first')), ['first', false]); assert.deepEqual(read(doc('m1', 'first'), kept('m1', 'mine', 5)), ['mine', true])
  assert.deepEqual(read(doc('m1', 'first'), kept('m2', 'other', 5)), ['first', false])
  assert.deepEqual(read(doc('m1', 'older', { isEdited: { booleanValue: true }, editedAt: time(3) }), kept('m1', 'mine', 5)), ['mine', true])
  assert.deepEqual(read(doc('m1', 'newer', { isEdited: { booleanValue: true }, editedAt: time(7) }), kept('m1', 'mine', 5)), ['newer', true])
  assert.equal(decodeMessage(doc('m1', 'first'), dialogWith(roomWith(kept('m1', 'mine', 5))))!.version, decodeMessage(doc('m1', 'first'), dialogWith())!.version)
  assert.equal(decodeMessage(doc('m1', '', { type: text('image'), caption: text('seen') }), dialogWith(roomWith(kept('m1', 'mine', 5))))!.edited, false)
})

test('only this account’s own, whole, is taken; it is neither a message nor a reaction', () => {
  assert.equal(heldEdit(kept('m1', 'mine', 5), you), null); assert.equal(heldEdit(kept('m1', '', 5), me), null); assert.equal(heldEdit(kept('m1', 'mine', 5, { kind: text('reactions') }), me), null)
  assert.equal(heldEdit(doc('m1', 'first'), me), null); assert.deepEqual([heldEdit(kept('m1', 'mine', 5), me)?.chatId, heldEdit(kept('m1', 'mine', 5, { earlier: { arrayValue: { values: [text('rev4'), text('rev3')] } } }), me)?.revisions], [chatId, ['rev5', 'rev4', 'rev3']])
})

function account() {
  let events: WatchEvents | null = null; const heard: string[][] = []
  const held = new HeldMessages(me, { signal } as never, () => {}, ids => heard.push(ids), Date.now, () => ({ watch: (_t: unknown, _s: AbortSignal, e: WatchEvents) => { events = e; return () => {} }, close: () => {} }) as never)
  held.resume()
  return { held, heard, drop: () => events!.reconnecting!(), say: (...docs: FirestoreDocument[]) => events!.snapshot(new Map(docs.map(item => [item.name, item]))) }
}

test('the room is told when they come, change and go; its line in the list says them, and only for that message', () => {
  const a = account(), room = a.held.room(chatId); let told = 0; const off = room.changed(() => told++)
  a.say(kept('m1', 'mine', 5)); a.say(kept('m1', 'mine', 5)); a.say(kept('m1', 'again', 6)); assert.equal(room.edit!('m1')?.text, 'again'); assert.equal(room.list().length, 0)
  const line = (top?: string): string => { const value = dialogWith(room, { preview: 'first', ...(top ? { topMessageId: top } : {}) }); takeOwnWords(value); return value.summary.preview }
  assert.deepEqual([line('m1'), line('m2'), line()], ['again', 'first', 'first'])
  a.say(); assert.equal(room.edit!('m1'), null); assert.deepEqual([told, a.heard.length, line('m1')], [3, 3, 'first']); off(); a.held.close()
})

test('while they may be old, a line that moved since is the message’s own', () => {
  const a = account(), room = a.held.room(chatId); a.say(kept('m1', 'mine', 5)); assert.equal(room.line!('m1', 'first'), 'mine'); assert.equal(room.known!(), true)
  a.drop(); assert.equal(room.known!(), false); assert.deepEqual([room.line!('m1', 'first'), room.line!('m1', 'newer'), room.line!('m1', 'first')], ['mine', null, 'mine'])
  a.say(kept('m1', 'mine', 5)); assert.equal(room.line!('m1', 'newer'), 'mine'); a.drop(); assert.equal(room.line!('m1', 'newer'), 'mine')
  a.say(); a.say(kept('m1', 'again', 8)); a.drop(); assert.equal(room.line!('m1', 'other'), 'again', 'what it was drawn over before went with it')
  const row = (preview: string): string => { const value = dialogWith(room, { preview, topMessageId: 'm1' }); takeOwnWords(value); return value.summary.preview }
  a.say(kept('m1', 'again', 8)); assert.equal(row('first'), 'again'); a.drop(); assert.deepEqual([row('first'), row('newer')], ['again', 'newer']); a.held.close()
})

test('words read by themselves are drawn at once, as those the listen brings, and go the same way', () => {
  const a = account(), room = a.held.room(chatId); a.drop(); let told = 0; const off = room.changed(() => told++), own = heldEdit(kept('m1', 'mine', 5), me)
  room.learn!('m1', own); assert.deepEqual([room.edit!('m1')?.text, told, a.heard], ['mine', 1, [[chatId]]]); room.learn!('m1', own); assert.equal(told, 1)
  room.learn!('m1', null); assert.deepEqual([room.edit!('m1'), told], [null, 2]); off(); a.held.close(); room.learn!('m1', own); assert.equal(room.edit!('m1'), null)
})

test('a message followed by its id is said again when only its words here changed', () => {
  const a = account(), dialog = dialogWith(a.held.room(chatId)), name = doc('m1', '').name, seen: string[] = []; let events: WatchEvents | null = null
  const stop = watchMessages({ watch: (_t: unknown, _s: AbortSignal, e: WatchEvents) => { events = e; return () => {} } } as never, dialog, [name], signal,
    { snapshot: rows => { seen.push(decodeMessage(rows.get(name)!, dialog)!.text) }, state: () => {} } as WatchEvents, 1)
  events!.snapshot(new Map([[name, doc('m1', 'first')]])); a.say(kept('m1', 'mine', 5)); a.say(kept('m1', 'mine', 5), kept('m2', 'other', 6)); a.say()
  assert.deepEqual(seen, ['first', 'mine', 'first']); stop(); a.held.close()
})

test('in the room: the message, a quote of it and the line drawn before the history all say them', async () => {
  const a = account(); a.say(kept('m1', 'mine', 5))
  const dialog = { ...dialogWith(a.held.room(chatId), { top: { seconds: 1_790_000_001, nanoseconds: 0, id: 'm1' }, topMessageId: 'm1' }), topLine: { id: 'm1', text: 'first', senderId: me } } as ReadDialog; let events: WatchEvents | null = null
  const history = new HistoryReader(dialog, { watch: (target: unknown, _s: AbortSignal, e: WatchEvents) => { if (JSON.stringify(target).includes('"collectionId":"messages"')) events = e; return () => {} } } as unknown as FirestoreReader,
    () => {}, () => 1, () => false, () => true, () => [], () => null, () => {}), shown = (): (string | undefined)[] => history.snapshot.messages.flatMap(item => [item.text, item.ownWords])
  history.start(); const mark = a.held.room(chatId).edit!('m1')!.version; assert.deepEqual(shown(), ['mine', mark])
  const rows = [doc('m1', 'first'), doc('m2', 'the answer', { createdAt: time(1), replyToId: text('m1') })]
  events!.resumeToken?.('t' as never); events!.snapshot(new Map(rows.map(row => [row.name, row]))); events!.state('ready')
  assert.deepEqual(shown(), ['mine', mark, 'the answer', undefined]); assert.equal((history.snapshot.messages[1]!.reply as { text?: string }).text, 'mine')
  a.say(); history.heldChanged(); assert.deepEqual(shown(), ['first', undefined, 'the answer', undefined]); a.held.close()
})

const action = { id: 'rev1', chatId, messageId: 'm1', text: 'mine' }, answer = { ok: true, roomId: chatId, messageId: 'm1', clientRevision: 'rev1', text: 'mine', alreadyApplied: false }
type Say = Record<string, unknown> | Error | Response | ((payload: Record<string, unknown>) => Record<string, unknown>)
function server(socket: Say[] | null, callable: Say[]) {
  const sent: Record<string, unknown>[] = [], called: Record<string, unknown>[] = []
  const auth = { signal, authorize: async () => ({ idToken: 't', appCheckToken: 'a', expiresAt: Date.now() + 3_600_000 }), sender: { ready: true, edits: socket !== null,
    edit: async (payload: Record<string, unknown>) => { sent.push(payload); const say = socket!.shift()!; if (say instanceof Error) throw say; return typeof say === 'function' ? say(payload) : say } } } as never
  const fetched = async (_url: unknown, init: { body: string }): Promise<Response> => { called.push(JSON.parse(init.body).data); const say = callable.shift()!; if (say instanceof Error) throw say; return say instanceof Response ? say : new Response(JSON.stringify({ result: say })) }
  return { sent, called, auth, run: async <T>(work: () => Promise<T>): Promise<T> => { const before = globalThis.fetch; globalThis.fetch = fetched as never; try { return await work() } finally { globalThis.fetch = before } } }
}
const refusal = (reason: string, more = {}) => ({ ok: false, error: reason, reason, ...more })

test('the request names the words it started from and its own id; the socket first, and the callable when that has no answer to stand on', async () => {
  const one = server([{ ...answer }], []); assert.equal(await one.run(() => editMessageText(one.auth, me, action, '처음 글', signal)), true)
  assert.deepEqual(one.sent, [{ chatId, messageId: 'm1', text: 'mine', baseDigest: createHash('sha256').update('처음 글').digest('hex'), clientRevision: 'rev1', expectedUid: me }]); assert.equal(one.called.length, 0)
  for (const lost of [refusal('UNAUTHORIZED'), refusal('PERSIST_FAILED'), new Error('timeout')]) {
    const two = server([lost], [{ ...answer, alreadyApplied: true }]); assert.equal(await two.run(() => editMessageText(two.auth, me, action, 'a', signal)), true); assert.deepEqual(two.called, two.sent)
  }
  const none = server(null, [{ ...answer }]); assert.equal(await none.run(() => editMessageText(none.auth, me, action, 'a', signal)), true); assert.deepEqual([none.sent.length, none.called.length], [0, 1])
})

test('off, or no such function: not done, so it is written as before; any other refusal is the last word', async () => {
  const run = (socket: Say[] | null, callable: Say[]) => { const s = server(socket, callable); return s.run(() => editMessageText(s.auth, me, action, 'a', signal)) }
  assert.equal(await run([refusal('EDIT_OFF')], []), false); assert.equal(await run(null, [refusal('EDIT_OFF')]), false)
  assert.equal(await run(null, [new Response('<html>', { status: 404 })]), false)
  for (const reason of ['NOT_OWN', 'NOT_EDITABLE', 'MESSAGE_DELETED', 'NOT_MEMBER', 'SUSPENDED']) await assert.rejects(run([refusal(reason)], []), (e: unknown) => e instanceof MessageMutationFailure && e.definitive && !e.stale)
  await assert.rejects(run([refusal('EDIT_CONFLICT')], []), (e: unknown) => e instanceof MessageMutationFailure && e.definitive && e.stale)
  await assert.rejects(run([refusal('FLOOD_WAIT', { retryAfterMs: 4000 })], []), (e: unknown) => e instanceof FloodWaited && e.waitMs === 4000)
  await assert.rejects(run(null, [refusal('PERSIST_FAILED')]), (e: unknown) => e instanceof MessageMutationFailure && !e.definitive)
  await assert.rejects(run(null, [{ ...answer, clientRevision: 'another' }]), (e: unknown) => e instanceof MessageMutationFailure && !e.definitive)
  await assert.rejects(run(null, [new Response('{"error":{"status":"PERMISSION_DENIED"}}', { status: 403 })]), (e: unknown) => e instanceof MessageMutationFailure && e.definitive)
  await assert.rejects(run(null, [new Response('<html>', { status: 502 })]), (e: unknown) => e instanceof MessageMutationFailure && !e.definitive)
  const gone = server([], []); const left = new AbortController(); left.abort()
  await assert.rejects(gone.run(() => editMessageText({ ...(gone.auth as object), sender: { edits: true, edit: async () => { throw new Error('closed') } } } as never, me, action, 'a', left.signal)), NotEmitted)
})

test('the socket takes an edit only while the server says it has them; the account asks its switch, keeps the last answer when a read fails, and gives it to both rooms', async () => {
  const transport = new SocketMessageTransport('1.0.0', {} as never), sent: string[] = []
  const socket = { connected: true, io: { engine: { transport: { writable: true } } }, volatile: { timeout: () => ({ emitWithAck: async (event: string) => { sent.push(event); return { ok: true } } }) } }
  Object.assign(transport as unknown as Record<string, unknown>, { socket, currentState: 'ready', credentials: { uid: me }, capabilities: ['message-reactions'] })
  assert.equal(transport.editsReady, false); await assert.rejects(transport.editMessage({}, signal), NotEmitted); assert.deepEqual(sent, [])
  Object.assign(transport as unknown as Record<string, unknown>, { capabilities: ['message-edit'] }); assert.equal(transport.editsReady, true); assert.deepEqual(await transport.editMessage({}, signal), { ok: true }); assert.deepEqual(sent, ['editMessage'])
  const source = (path: string): string => readFileSync(path, 'utf8'), session = source('src/main/accounts/session.ts'), controller = source('src/main/auth/controller.ts')
  assert.match(controller, /get edits\(\) \{ return isCurrentSender\(\) && owner\.transport\.editsReady && !owner\.transport\.silent\(\) \}/)
  assert.match(session, /sharedSwitch\(switchRead\(credentials, profile\.uid, 'message_edit_command', true\)\)/); assert.match(session, /editsAsked = await editSwitch\(\) \?\? editsAsked/)
  assert.match(session, /events\.actions\(chatId, snapshot\)\n {6}\}, editCommand\)/); assert.match(session, /this\.inquiryRows\?\.room\(inquiryId\) \?\? null, editCommand\)/)
})

// The queue, its table and a room document that moves as the server's does.
function queue(socket: Say[], options: { on?: (boolean | null)[]; own?: FirestoreDocument; room?: HeldRoom; stored?: FirestoreDocument; lookFails?: number; write?: () => void } = {}) {
  const db = new Database(':memory:')
  db.exec(`CREATE TABLE message_actions (sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, chat_id TEXT NOT NULL, message_id TEXT NOT NULL, digest TEXT NOT NULL, payload TEXT, state TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '');
    CREATE UNIQUE INDEX action_pending ON message_actions(chat_id,message_id) WHERE state IN ('queued','uncertain');`)
  const state = { doc: options.stored ?? doc('m1', 'first'), own: options.own ?? null, reads: 0, asked: 0 }, wrote: string[] = [], s = server(socket, []), dialog = dialogWith(options.room)
  const reader = { query: async (_parent: string, query: { from: { collectionId: string }[] }) => {
    if (query.from[0]!.collectionId === 'messages') { state.reads++; if (state.reads > 1 && options.lookFails && options.lookFails-- > 0) throw new Error('no answer'); return [state.doc] }
    if (!JSON.stringify(query).includes(`edit_${me}_m1`)) return []
    state.asked++; return state.own ? [state.own] : []
  }, editText: async (_doc: FirestoreDocument, words: string) => { wrote.push(words); options.write?.() } }
  const on = options.on ?? [true], actions = new MessageActions(me, s.auth, (async (command: never) => executeMessageAction(db, command)) as never, (() => ({ ready: true, reader, dialogs: new Map([[chatId, dialog]]) })) as never, () => {},
    async () => on.length > 1 ? on.shift()! : on[0]!), rows = (): StoredMessageAction[] => executeMessageAction(db, { kind: 'action-list' }) as StoredMessageAction[]
  const press = async (words: string, seen?: string): Promise<void> => { const message = decodeMessage(state.doc, dialog)!; await actions.enqueue(chatId, { id: 'rev1', messageId: 'm1', version: message.version, kind: 'edit', text: words, seen: seen ?? messageContent(message) }, message) }
  return { actions, state, wrote, sent: s.sent, rows, press }
}

test('on, an edit goes as the command and is not written; off, or turned away as off, it is written as before', async () => {
  const on = queue([{ ...answer }]); await on.press('mine'); await until(() => on.rows().length === 0); assert.deepEqual([on.sent.length, on.sent[0]!.baseDigest, on.wrote], [1, wordsDigest('first'), []]); await on.actions.close()
  const off = queue([], { on: [false] }); await off.press('mine'); await until(() => off.rows().length === 0); assert.deepEqual([off.sent.length, off.wrote], [0, ['mine']]); await off.actions.close()
  const late = queue([refusal('EDIT_OFF')]); await late.press('mine'); await until(() => late.rows().length === 0); assert.deepEqual([late.sent.length, late.wrote], [1, ['mine']]); await late.actions.close()
  // Written as before, it is once more what may not be sent twice.
  const unsure = queue([refusal('EDIT_OFF')], { on: [true], write: () => { throw new MessageMutationFailure('no answer') } }); await unsure.press('mine')
  await until(() => unsure.wrote.length > 0); await new Promise(resolve => setTimeout(resolve, 100)); const left = unsure.rows()[0]?.state; await unsure.actions.close(); assert.deepEqual([left, unsure.sent.length, unsure.wrote], ['uncertain', 1, ['mine']])
  const no = queue([refusal('NOT_EDITABLE')]); await no.press('mine'); await until(() => no.rows()[0]?.state === 'failed')
  assert.deepEqual([no.wrote, (await no.actions.snapshot(chatId)).items[0]?.words], [[], 'mine'], 'the words typed are not lost, whatever the reason'); await no.actions.close()
})

test('a switch that could not be read is not «off»: the server is asked, and only its word that it is off has it written', async () => {
  const a = queue([{ ...answer }], { on: [null] }); await a.press('mine'); await until(() => a.rows().length === 0); assert.deepEqual([a.sent.length, a.wrote], [1, []]); await a.actions.close()
  const off = queue([refusal('EDIT_OFF')], { on: [null] }); await off.press('mine'); await until(() => off.rows().length === 0); assert.deepEqual([off.sent.length, off.wrote], [1, ['mine']]); await off.actions.close()
  const before = FirestoreReader.prototype.getDocument, flag = (name: string, on: boolean): FirestoreDocument => ({ name: 'd', fields: { [name]: { booleanValue: on } } }) as unknown as FirestoreDocument
  const read = (config: FirestoreDocument | null | Error, access: FirestoreDocument | null | Error, whole = true): Promise<boolean | string> => {
    FirestoreReader.prototype.getDocument = (async (path: string) => { const say = path.includes('/app_config/') ? config : access; if (say instanceof Error) throw say; return say }) as never
    return switchRead({ signal, authorize: async () => ({}) } as never, me, 'message_edit_command', whole)().catch(() => 'not read')
  }
  try {
    const lost = new ReadFailure('network'), no = new ReadFailure('permission')
    assert.deepEqual([await read(null, null), await read(null, flag('messageEditCommand', true)), await read(flag('enabled', true), lost), await read(flag('enabled', false), no)], [false, true, true, false])
    assert.deepEqual([await read(lost, null), await read(flag('enabled', false), lost), await read(null, lost), await read(null, lost, false)], ['not read', 'not read', 'not read', false])
  } finally { FirestoreReader.prototype.getDocument = before }
})

test('while the kept words are not known here they are asked for, drawn, and what an edit starts from; known, nobody is asked', async () => {
  // The listen of the kept words as it is: `away` before its first answer or between two.
  const own = kept('m1', 'mine', 5), words = (say: FirestoreDocument[], away: boolean) => { const a = account(); if (say.length) a.say(...say); if (away) a.drop(); return a }
  const over = async (a: ReturnType<typeof account>, seen: string, server: FirestoreDocument | null, say: Say = { ...answer }) => {
    const q = queue([say], { room: a.held.room(chatId), own: server }); await q.press('mine, again', messageContent(decodeMessage(doc('m1', seen), dialogWith())!)); await until(() => q.rows().length === 0 || q.rows()[0]?.state === 'failed')
    const out = { base: q.sent.map(item => item.baseDigest), wrote: q.wrote, asked: q.state.asked, words: (await q.actions.snapshot(chatId)).items[0]?.words, here: a.held.room(chatId).edit!('m1')?.text }
    await q.actions.close(); a.held.close(); return out
  }
  // Pressed over what is there (left in the queue by an app that ended): it goes, from those words.
  assert.deepEqual(await over(words([], true), 'mine', own), { base: [wordsDigest('mine')], wrote: [], asked: 1, words: undefined, here: 'mine' })
  assert.deepEqual(await over(words([own], false), 'mine', own), { base: [wordsDigest('mine')], wrote: [], asked: 0, words: undefined, here: 'mine' })
  assert.deepEqual(await over(words([], true), 'first', null), { base: [wordsDigest('first')], wrote: [], asked: 1, words: undefined, here: undefined })
  // Over others, which the window had not shown: nothing goes, the words come back, and what is there is on the screen now.
  const unseen = await over(words([], true), 'first', own); assert.deepEqual([unseen.base, unseen.wrote, unseen.words, unseen.here], [[], [], 'mine, again', 'mine'])
  const phone = await over(words([own], true), 'mine', kept('m1', 'from the phone', 9)); assert.deepEqual([phone.base, phone.words, phone.here], [[], 'mine, again', 'from the phone'])
  const late = await over(words([own], false), 'mine', kept('m1', 'from the phone', 9), refusal('EDIT_CONFLICT')); assert.deepEqual([late.base.length, late.words, late.here], [1, 'mine, again', 'from the phone'])
})

test('written as before, an edit has its time, so its words are the newer ones over any that were kept', async () => {
  const writes: { updateTransforms?: unknown; updateMask: { fieldPaths: string[] } }[] = []
  await FirestoreReader.prototype.editText.call({ commitMessage: async (all: typeof writes) => { writes.push(...all) } } as never, doc('m1', 'first'), 'first', signal)
  assert.deepEqual([writes.length, writes[0]!.updateMask.fieldPaths, writes[0]!.updateTransforms], [1, ['text', 'isEdited'], [{ fieldPath: 'editedAt', setToServerValue: 'REQUEST_TIME' }]])
})

test('a lock ends nothing of it: a scheduled message kept for this account is told at its time, as the others are', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /this\.held = new HeldMessages\(profile\.uid, credentials, listening,/); assert.doesNotMatch(session, /this\.held\.setLocked/)
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(widget, /if \(message\) \{ keepEditWords\(id, text\); editAgain\(message\); return \}[^}]*leftEdit\.current = \{ messageId: id, text, message: null \}\n\s*void window\.morse\.saveFieldDraft\(accountUid, 'edit', chatId, \{ messageId: id, text \}\)/, 'one not on screen comes back as an edit left here')
  assert.match(widget, /if \(editing\) \{ if \(editing\.id !== id\) keepEditWords\(id, text\); return \}\n\s*if \(message\)/, 'refused while another one is being edited, its words wait for it')
  assert.match(readFileSync('src/renderer/src/history/compose.tsx', 'utf8'), /if \(saved \|\| editingRef\.current\?\.id === target\.id\) return; restoredEdits\.set\(target\.id, next\); if \(!editingRef\.current\) onEditAgain\(target\)/)
  assert.match(session, /const listening = \(\): void => \{ if \(this\.closed \|\| this\.connection !== 'ready'\) throw/); assert.equal('setLocked' in HeldMessages.prototype, false)
})

test('over words kept here, it starts from those; ones that changed since they were seen are not written over', async () => {
  const room = roomWith(kept('m1', 'mine', 5)), a = queue([{ ...answer }], { room }); await a.press('mine, again'); await until(() => a.rows().length === 0); assert.equal(a.sent[0]!.baseDigest, wordsDigest('mine')); await a.actions.close()
  const seen = messageContent(decodeMessage(doc('m1', 'first'), dialogWith())!), b = queue([{ ...answer }], { room }); await b.press('over it', seen); await until(() => b.rows()[0]?.state === 'failed'); assert.deepEqual([b.sent.length, b.wrote], [0, []]); await b.actions.close()
})

test('words that moved on the server are read once more; still others then, it is refused and nothing is written', async () => {
  const again = queue([refusal('EDIT_CONFLICT'), { ...answer }]); await again.press('mine'); await until(() => again.rows().length === 0); assert.deepEqual(again.sent.map(item => item.clientRevision), ['rev1', 'rev1']); await again.actions.close()
  const no = queue([refusal('EDIT_CONFLICT'), refusal('EDIT_CONFLICT')]); await no.press('mine'); await until(() => no.rows()[0]?.state === 'failed'); assert.deepEqual([no.sent.length, no.wrote], [2, []])
  assert.equal((await no.actions.snapshot(chatId)).items[0]?.words, 'mine'); await no.actions.close()
})

test('an answer that is lost: what the server has of it ends it, wherever it is kept; nothing there, the same request goes again', { timeout: 60_000 }, async () => {
  // The server takes it and its answer does not come: what it did is there when the app looks.
  const lost = (take: () => void): Say => () => { take(); return refusal('PERSIST_FAILED') }, old = globalThis.fetch
  globalThis.fetch = (async () => new Response('<html>', { status: 502 })) as never
  try {
    const receipt = { editRequest: { mapValue: { fields: { clientRevision: text('rev1') } } } }
    const place = queue([lost(() => { place.state.doc = doc('m1', 'mine', receipt, 2) })]); await place.press('mine'); await until(() => place.rows().length === 0); assert.deepEqual([place.sent.length, place.wrote], [1, []]); await place.actions.close()
    const apart = queue([lost(() => { apart.state.own = kept('m1', 'mine', 5, { clientRevision: text('rev1') }) })]); await apart.press('mine'); await until(() => apart.rows().length === 0); assert.deepEqual([apart.sent.length, apart.wrote], [1, []]); await apart.actions.close()
    // Two more edits went after it from elsewhere: its id is among those the server took before the last.
    const behind = { editRequest: { mapValue: { fields: { clientRevision: text('rev3'), earlier: { arrayValue: { values: [text('rev1'), text('rev2')] } } } } } }
    const past = queue([lost(() => { past.state.doc = doc('m1', 'words from elsewhere', behind, 4) })]); await past.press('mine'); await until(() => past.rows().length === 0); assert.deepEqual([past.sent.length, past.wrote], [1, []]); await past.actions.close()
    const hidden = queue([lost(() => { hidden.state.own = kept('m1', 'words from elsewhere', 5, { clientRevision: text('rev3'), earlier: { arrayValue: { values: [text('rev2'), text('rev1')] } } }) })]); await hidden.press('mine')
    await until(() => hidden.rows().length === 0); assert.deepEqual([hidden.sent.length, hidden.wrote], [1, []]); await hidden.actions.close()
    // No word of who wrote it, but the words are those.
    const alike = queue([lost(() => { alike.state.doc = doc('m1', 'mine', { isEdited: { booleanValue: true } }, 3) })], { lookFails: 1 }); await alike.press('mine'); await until(() => alike.rows().length === 0); assert.deepEqual([alike.sent.length, alike.wrote], [1, []]); await alike.actions.close()
    // The look failed as well, and another edit is over it when it is tried again: it is known by its id, not called a refusal.
    const late = queue([lost(() => { late.state.doc = doc('m1', 'words from elsewhere', receipt, 3) })], { lookFails: 1 }); await late.press('mine'); await until(() => late.rows().length === 0); assert.deepEqual([late.sent.length, late.wrote], [1, []]); await late.actions.close()
    // And the reading before it goes again: it waits, and is never called refused.
    const twice = queue([lost(() => { twice.state.doc = doc('m1', 'words from elsewhere', receipt, 3) })], { lookFails: 2 }); await twice.press('mine'); const states = new Set<string>()
    await until(() => { for (const row of twice.rows()) states.add(row.state); return twice.rows().length === 0 }); assert.deepEqual([[...states], twice.sent.length, twice.wrote], [['queued'], 1, []]); await twice.actions.close()
    const none = queue([refusal('PERSIST_FAILED'), { ...answer }]); await none.press('mine'); await until(() => none.rows().length === 0); assert.deepEqual([none.sent.length, none.wrote], [2, []]); assert.deepEqual(none.sent[1], none.sent[0]); await none.actions.close()
  } finally { globalThis.fetch = old }
})

test('told to wait, the same request goes when the server said, not before', async () => {
  const a = queue([refusal('FLOOD_WAIT', { retryAfterMs: 40_000 })]), waits = (): number => ((a.actions as unknown as { retries: Map<string, { at: number }> }).retries.get('rev1')?.at ?? 0) - Date.now()
  await a.press('mine'); await until(() => waits() > 0); assert.ok(waits() > 35_000 && waits() <= 40_000); assert.deepEqual([a.rows()[0]?.state, a.wrote], ['queued', []]); await a.actions.close()
})

test('an inquiry room’s edit is the same command, naming the inquiry; asked again under its id, and written as before when it is off', { timeout: 60_000 }, async () => {
  const run = async (on: boolean | null, say: Say[]) => {
    const s = server(say, []), wrote: string[] = [], item = { id: 'i1', own: true, kind: 'text', text: 'first', edited: false }
    const inquiries = new ChannelInquiries(me, s.auth, () => {}, () => ({ authorName: '나', authorPhotoURL: null }), () => true, () => {}, async () => {}, async () => {}, undefined, undefined, undefined, undefined, async () => on)
    Object.assign(inquiries as object, { requireThread: () => ({ value: { items: [item] } }), reader: { editInquiryMessage: async (_room: string, _id: string, words: string) => { wrote.push(words) } } })
    const failed = await inquiries.edit({ requestId: 'r', inquiryId: 'ch1_s1', messageId: 'i1', text: 'mine' } as never).then(() => '', (error: Error) => error.message)
    return { sent: s.sent, wrote, failed }
  }
  const took: Say = payload => ({ ok: true, roomId: payload.inquiryId, messageId: 'i1', clientRevision: payload.clientRevision }), old = globalThis.fetch
  globalThis.fetch = (async () => new Response('<html>', { status: 502 })) as never
  try {
    const off = await run(false, []); assert.deepEqual([off.sent.length, off.wrote, off.failed], [0, ['mine'], '']); const late = await run(true, [refusal('EDIT_OFF')]); assert.deepEqual([late.sent.length, late.wrote, late.failed], [1, ['mine'], ''])
    const unread = await run(null, [took]); assert.deepEqual([unread.sent.length, unread.wrote, unread.failed], [1, [], ''], 'a switch not read is not «off»')
    const shut = await run(true, [refusal('CHAT_RESTRICTED')]); assert.deepEqual([shut.sent.length, shut.wrote, shut.failed], [1, [], '메시지를 편집하지 못했어요.'])
    const moved = await run(true, [refusal('EDIT_CONFLICT')]); assert.deepEqual([moved.wrote, moved.failed], [[], '메시지가 변경됐어요. 최신 메시지에서 다시 선택해 주세요.'])
    const lost = await run(true, [refusal('PERSIST_FAILED'), refusal('FLOOD_WAIT', { retryAfterMs: 20 }), took]); assert.deepEqual([lost.sent.length, lost.failed], [3, '']); assert.equal(new Set(lost.sent.map(item => item.clientRevision)).size, 1); assert.deepEqual(lost.wrote, [])
    assert.deepEqual([lost.sent[0]!.inquiryId, 'chatId' in lost.sent[0]!, lost.sent[0]!.baseDigest], ['ch1_s1', false, wordsDigest('first')])
    const never = await run(true, [refusal('PERSIST_FAILED'), refusal('PERSIST_FAILED'), refusal('PERSIST_FAILED')]); assert.deepEqual([never.sent.length, never.wrote, never.failed], [3, [], '편집 결과를 확인하지 못했어요. 잠시 후 대화를 확인해 주세요.'])
  } finally { globalThis.fetch = old }
})

test('in the window: an edit over words kept here stays until they move, and gives way to them', async () => {
  const bridge = globalThis as unknown as { window?: unknown }, before = bridge.window; bridge.window = { morse: { mutateMessage: async () => {} } }
  try {
    const message = { id: 'w1', chatId, version: 'v1', kind: 'text', text: 'first', attachments: [], position: { seconds: 1, nanoseconds: 0, id: 'w1' } } as unknown as ChatMessage
    await editMessage(me, message, 'mine'); assert.equal(overlayMessage(me, message)?.text, 'mine')
    // Edited once more before the first has come back: what is shown is the last, over the words from before both.
    await editMessage(me, overlayMessage(me, message)!, 'mine, twice'); assert.equal(overlayMessage(me, message)?.text, 'mine, twice'); await editMessage(me, message, 'mine')
    // The words of an edit before it, not here yet: the one just made stays over them.
    assert.equal(overlayMessage(me, { ...message, version: 'v2' })?.text, 'mine')
    const own = { ...message, text: 'mine', edited: true, ownWords: 'k1' } as ChatMessage; assert.equal(overlayMessage(me, own), own); reconcileMessages(me, chatId, [own]); assert.equal(overlayMessage(me, message)?.text, 'first')
    await editMessage(me, own, 'again'); assert.equal(overlayMessage(me, own)?.text, 'again'); const other = { ...own, text: 'from the other computer', ownWords: 'k2' } as ChatMessage; assert.equal(overlayMessage(me, other), other)
    reconcileMessages(me, chatId, [other]); await deleteMessage(me, other); assert.equal(overlayMessage(me, other), null); reconcileMessages(me, chatId, [])
    // Refused, for whatever reason and also when this window did not make it (the app was opened again): the words go back to the box.
    const back: string[][] = [], failed = (kind: string, more = {}) => ({ id: `x${back.length}`, messageId: 'w1', kind, preview: 'first', state: 'failed', reason: '보내지 못함', busy: false, ...more })
    Object.assign(bridge.window as { morse: object }, { morse: { mutateMessage: async () => {}, dismissMessageAction: async () => {} } })
    reconcileActions(me, chatId, { revision: 1, ready: true, message: '', items: [failed('edit', { words: 'mine' }), failed('delete')] } as never, (id, words) => { back.push([id, words]) }); assert.deepEqual(back, [['w1', 'mine']])
  } finally { bridge.window = before }
})
