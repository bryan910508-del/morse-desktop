import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import { MessageActions } from '../../src/main/messaging/message-actions'
import { AccountSession } from '../../src/main/accounts/session'
import { HistoryReader } from '../../src/main/accounts/history-reader'
import { FirestoreReader } from '../../src/main/network/firestore-rpc'
import { MessageMutationFailure } from '../../src/main/network/contracts'
import { executeMessageAction } from '../../src/main/storage/message-action-table'
import type { MessageActionCommand, StoredMessageAction } from '../../src/main/storage/message-action-protocol'
import { decodeMessage, documents, type FirestoreDocument } from '../../src/main/network/firestore-values'
import { controller } from '../../src/renderer/src/app/ui'
import { deleteMessage, editMessage, overlayMessage, reconcileActions, reconcileMessages, toggleReaction } from '../../src/renderer/src/history/message-overlay'
import type { ChatMessage } from '../../src/shared/model'
import type { MessageActionRequest, MessageActionsSnapshot } from '../../src/shared/message-actions'

// #456 (review 12-20 23:4x): an edit and a delete go on when the message's document moved but what the person saw did not — the server's own stamp after
// an edit (#438 changedAt), a reaction, a read mark, a pin. Only words, a picture or a kind that really changed refuse it. Each case runs through the
// window's own request, the account's checks, the queue's table and a room document that moves as the server's does.
const uid = 'u1', chatId = 'c1', path = `${documents}/chats/${chatId}/messages/m1`
const dialog = { accountUid: uid, participantNames: {}, summary: { id: chatId, kind: 'direct', participantUids: [uid, 'u2'] } }
const settle = async (): Promise<void> => { for (let i = 0; i < 12; i++) await new Promise(resolve => setTimeout(resolve, 2)) }
function room() {
  const db = new Database(':memory:')
  db.exec(`CREATE TABLE message_actions (sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL,
    chat_id TEXT NOT NULL, message_id TEXT NOT NULL, digest TEXT NOT NULL, payload TEXT, state TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '');
    CREATE UNIQUE INDEX action_pending ON message_actions(chat_id,message_id) WHERE state IN ('queued','uncertain');`)
  let clock = 0, ready = true, server: FirestoreDocument | null = null
  const writes: string[] = [], before: (() => void)[] = [], toasts: string[] = []
  // The room document moves: the fields given change, its version always does.
  const move = (fields: Record<string, unknown>): void => { server = { name: path, createTime: { seconds: '1790121600', nanos: 0 }, updateTime: { seconds: '1790121600', nanos: ++clock },
    fields: { senderId: { stringValue: uid }, type: { stringValue: 'text' }, text: { stringValue: '처음 글' }, createdAt: { timestampValue: { seconds: '1790121600', nanos: 0 } }, ...server?.fields, ...fields } } as unknown as FirestoreDocument }
  move({})
  const commit = (doc: FirestoreDocument, done: () => void): void => {
    before.shift()?.()
    if (!server || JSON.stringify(doc.updateTime) !== JSON.stringify(server.updateTime)) throw Object.assign(new MessageMutationFailure('moved', true), { stale: true })
    done()
  }
  const reader = { query: async (_parent: string, query: { from: { collectionId: string }[] }) => query.from[0]!.collectionId === 'messages' && server ? [server] : [],
    editText: async (doc: FirestoreDocument, text: string) => commit(doc, () => { writes.push(`edit ${text}`); move({ text: { stringValue: text }, isEdited: { booleanValue: true } }) }),
    deleteMessage: async (doc: FirestoreDocument) => commit(doc, () => { writes.push('delete'); server = null }) }
  const store = async <T>(command: MessageActionCommand): Promise<T> => executeMessageAction(db, command) as T
  const queue = (): MessageActions => new MessageActions(uid, { signal: new AbortController().signal, sender: { ready: true } } as never, store as never, (() => ({ ready, reader, dialogs: new Map([[chatId, dialog]]) })) as never, () => {})
  let actions = queue()
  // What this window holds: the document as it last heard of it.
  let held = server as FirestoreDocument | null
  const seen = (): ChatMessage => decodeMessage(held!, dialog as never)!
  const hear = (): void => { held = server; reconcileMessages(uid, chatId, held ? [seen()] : []) }
  const selected = Object.assign(Object.create(HistoryReader.prototype) as object, { closed: false, failed: false, paging: null, dialog })
  Object.defineProperties(selected, { rows: { get: () => new Map(held ? [[path, held]] : []) }, value: { get: () => ({ status: 'ready', messages: held ? [seen()] : [] }) } })
  Object.assign(globalThis, { window: { morse: { dismissMessageAction: async () => {}, mutateMessage: (_uid: string, id: string, request: MessageActionRequest) => (AccountSession.prototype as unknown as { mutateMessage(this: unknown, chatId: string, request: MessageActionRequest): Promise<void> })
    .mutateMessage.call({ closed: false, status: 'ready', selected, actions, deletedChatListMessage() {} }, id, request) } } })
  controller.toast = ((text: string) => { toasts.push(text) }) as never
  const rows = (): StoredMessageAction[] => executeMessageAction(db, { kind: 'action-list' }) as StoredMessageAction[]
  return { move, hear, seen, rows, writes, toasts, before, text: () => server?.fields.text?.stringValue ?? null, store,
    offline: () => { ready = false; actions.pause() }, online: () => { ready = true; actions.resume() }, restart: async () => { await actions.close(); actions = queue() }, close: () => actions.close(),
    snapshot: async (): Promise<MessageActionsSnapshot> => actions.snapshot(chatId) }
}
const stamp = { changedAt: { timestampValue: { seconds: '1790121601', nanos: 0 } } }

test('① edited, stamped by the server, then edited again and deleted at once: both go, heard of the stamp or not', async () => {
  for (const heard of [true, false]) {
    const r = room(); assert.equal(await editMessage(uid, r.seen(), '고친 글'), true); await settle(); r.hear()
    const shown = r.seen(); r.move(stamp); if (heard) r.hear()
    assert.equal(await editMessage(uid, shown, '또 고친 글'), true, `heard ${heard}`); await settle()
    assert.deepEqual(r.writes, ['edit 고친 글', 'edit 또 고친 글']); r.hear()
    const again = r.seen(); r.move(stamp); if (heard) r.hear()
    assert.equal(await deleteMessage(uid, again), true); await settle()
    assert.equal(r.text(), null); assert.deepEqual(r.toasts, []); assert.deepEqual(r.rows(), []); await r.close()
  }
})

test('① an edit of the words this window shows before the room has answered goes over the words it wrote', async () => {
  const r = room(), first = r.seen(); await editMessage(uid, first, '고친 글'); const shown = overlayMessage(uid, r.seen())!
  assert.equal(shown.text, '고친 글'); await settle(); r.move(stamp); assert.equal(await editMessage(uid, shown, '또 고친 글'), true); await settle()
  assert.equal(r.text(), '또 고친 글'); assert.deepEqual(r.rows(), []); await r.close()
})

test('② a reaction, a read mark or a pin while the edit box is open: the edit, the delete and a reaction go', async () => {
  for (const fields of [{ reactions: { mapValue: { fields: { '❤️': { arrayValue: { values: [{ stringValue: 'u2' }] } } } } } }, { readBy: { arrayValue: { values: [{ stringValue: 'u2' }] } } }, { isPinned: { booleanValue: true } }]) {
    for (const act of ['edit', 'delete'] as const) {
      const r = room(), open = r.seen(); r.move(fields); r.hear()
      assert.equal(act === 'edit' ? await editMessage(uid, open, '고친 글') : await deleteMessage(uid, open), true, `${Object.keys(fields)[0]} ${act}`)
      if (act === 'edit') assert.equal(overlayMessage(uid, r.seen())?.text, '고친 글', 'shown at once, over the copy that moved')
      await settle(); assert.deepEqual(r.writes, [act === 'edit' ? 'edit 고친 글' : 'delete']); assert.deepEqual(r.rows(), []); r.hear(); await r.close()
    }
  }
  const r = room(), open = r.seen(); r.move({ isPinned: { booleanValue: true } }); r.hear(); assert.equal(await toggleReaction(uid, open, '👍'), true); await r.close()
})

test('③ another device changed the words: refused, whether this window had heard of it or not; on what is there now it goes', async () => {
  for (const heard of [true, false]) {
    const r = room(), open = r.seen(); r.move({ text: { stringValue: '폰에서 바꾼 글' }, isEdited: { booleanValue: true } }); if (heard) r.hear()
    const refused: unknown[][] = [], taken = await editMessage(uid, open, '내 글'); await settle()
    assert.equal(taken, !heard); assert.deepEqual(r.writes, []); assert.equal(r.text(), '폰에서 바꾼 글')
    const reconcile = reconcileActions as unknown as (uid: string, chatId: string, snapshot: MessageActionsSnapshot, refused: (id: string, text: string) => void) => void
    reconcile(uid, chatId, await r.snapshot(), (id, text) => { refused.push([id, text]) })
    if (!heard) { assert.deepEqual(refused, [['m1', '내 글']], 'the queue\'s refusal gives the words back to the edit box'); for (const row of r.rows()) await r.store({ kind: 'action-dismiss', id: row.id }) }
    assert.equal(r.toasts.length, 1); r.hear(); assert.equal(await editMessage(uid, r.seen(), '내 글'), true); await settle(); assert.deepEqual(r.writes, ['edit 내 글']); await r.close()
  }
  for (const fields of [{ type: { stringValue: 'image' } }, { text: { stringValue: '__TALKY_SECRET__' } }]) { const r = room(), open = r.seen(); r.move(fields); await deleteMessage(uid, open); await settle(); assert.deepEqual(r.writes, [], Object.keys(fields)[0]); r.move({}); await r.close() }
})

test('④ the document moves again between the read and the write: read once more and written; never round and round', async () => {
  const once = room(); once.before.push(() => once.move(stamp)); await editMessage(uid, once.seen(), '고친 글'); await settle()
  assert.deepEqual(once.writes, ['edit 고친 글']); assert.deepEqual(once.rows(), []); await once.close()
  const changed = room(); changed.before.push(() => changed.move({ text: { stringValue: '폰에서 바꾼 글' } })); await editMessage(uid, changed.seen(), '고친 글'); await settle()
  assert.deepEqual(changed.writes, []); assert.equal(changed.rows()[0]?.state, 'failed', 'what is there is another device\'s now'); await changed.close()
  const busy = room(); let tries = 0; for (let i = 0; i < 20; i++) busy.before.push(() => { tries++; busy.move(stamp) }); await deleteMessage(uid, busy.seen()); await settle()
  assert.equal(tries, 2); assert.equal(busy.rows()[0]?.state, 'failed'); await busy.close()
  // The write is made on the version just read, and the store's refusal of an old one is told apart from any other.
  const answers: number[] = [9, 7], client = { commit: (_request: unknown, _meta: unknown, _options: unknown, done: (error: unknown) => void) => { queueMicrotask(() => done({ code: answers.shift() })); return { cancel() {} } } }
  const reader = Object.assign(Object.create(FirestoreReader.prototype) as FirestoreReader, { client, auth: { signal: new AbortController().signal, authorize: async () => ({ idToken: 'id', appCheckToken: 'check', expiresAt: Date.now() + 60000 }) }, bounded: (signal: AbortSignal) => signal })
  const failed = async (): Promise<unknown> => reader.editText({ name: path, updateTime: { seconds: '1', nanos: 0 }, fields: {} } as never, 'x', new AbortController().signal).catch(error => [(error as MessageMutationFailure).definitive, (error as { stale?: boolean }).stale ?? false])
  assert.deepEqual([await failed(), await failed()], [[true, true], [true, false]])
})

test('⑤ work left in the queue while the connection was gone, or by an app that ended: it goes when the words are the same', async () => {
  for (const same of [true, false]) {
    const r = room(); r.before.push(() => {}); const open = r.seen(), held = editMessage(uid, open, '고친 글'); r.offline(); await held.catch(() => {}); await settle()
    if (!r.rows().length) { r.online(); await editMessage(uid, open, '고친 글'); r.offline(); await settle() }
    assert.deepEqual(r.writes, []); await r.restart(); r.move(same ? stamp : { text: { stringValue: '폰에서 바꾼 글' } }); r.online(); await settle()
    assert.deepEqual(r.writes, same ? ['edit 고친 글'] : []); assert.equal(r.rows()[0]?.state, same ? undefined : 'failed'); await r.close()
  }
  // Left mid-send: an edit the server does not show, on words that are the same, is not said to have failed — it can be sent again.
  const r = room(); r.offline(); const key = r.seen(); r.online(); const held = editMessage(uid, key, '고친 글'); r.offline(); await held.catch(() => {}); await settle()
  const row = r.rows()[0]; if (row) { await r.store({ kind: 'action-claim', id: row.id }); r.move(stamp); await r.restart(); r.online(); await settle(); assert.equal(r.rows()[0]?.state, 'uncertain') } else assert.fail('nothing waiting')
  await r.close()
  // A row an earlier build left has no note of what was seen: only its own version, as before.
  const old = room(); await old.store({ kind: 'action-enqueue', action: { id: 'old', chatId, messageId: 'm1', version: old.seen().version, kind: 'edit', text: '고친 글', preview: '', state: 'queued', reason: '' } })
  old.move(stamp); old.online(); await settle(); assert.deepEqual(old.writes, []); assert.equal(old.rows()[0]?.state, 'failed'); await old.close()
})

test('a refused edit opens again on the message as it is now, with the words that were typed', () => {
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8'), compose = readFileSync('src/renderer/src/history/compose.tsx', 'utf8')
  assert.match(widget, /onEditAgain=\{editAgain\}/)
  assert.match(widget, /reconcileActions\(accountUid, chatId, next, \(id, text\) => editRefused\.current\(id, text\)\)/)
  assert.match(compose, /if \(shownEdit\.current === editing\.id\) return\n/, 'the same message, newer: the words stay')
})
