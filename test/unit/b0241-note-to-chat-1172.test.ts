import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { createHash } from 'node:crypto'
import Database from 'better-sqlite3-multiple-ciphers'
import { MessageActions } from '../../src/main/messaging/message-actions'
import { executeMessageAction } from '../../src/main/storage/message-action-table'
import type { MessageActionCommand, StoredMessageAction } from '../../src/main/storage/message-action-protocol'
import { decodeMessage, documents, messageNote } from '../../src/main/network/firestore-values'
import { heldChecks, heldMessage, heldReactions } from '../../src/main/accounts/held-messages'
import { textDigest } from '../../src/main/messaging/text-identity'
import { setNoteChecks } from '../../src/main/network/note-checks-api'
import { MessageMutationFailure, NotEmitted } from '../../src/main/network/contracts'
import { actionRequest } from '../../src/shared/message-actions'
import { checksDone, checksOver, noteCheckSelection, noteFields, noteOf, noteOfWire, noteToSend, noteWire, sentNote } from '../../src/shared/note-message'

// #1172 (contracts/1172-note-to-chat.md): a note sent to a chat, and the lines everyone there can check.
const uid = 'u1', chatId = 'c1', messageId = 'm1', stamp = { seconds: '1790121600', nanos: 0 }, version = '1790121600:0'
const body = '살 것\n- [x] 우유\n- [ ] 달걀\n```\n- [ ] 코드\n```\n  - [ ] 빵'
const text = (value: string): { stringValue: string } => ({ stringValue: value })
const noteDoc = (checks: Record<string, string> = {}, more: object = {}) => ({ name: `${documents}/chats/${chatId}/messages/${messageId}`, updateTime: stamp,
  fields: { senderId: text('u2'), type: text('text'), text: text('장보기\n살 것\n☐ 우유'), createdAt: { timestampValue: stamp }, noteTitle: text('장보기'), noteBody: text('살 것\n- [ ] 우유\n- [ ] 달걀'),
    noteLines: { arrayValue: { values: [{ integerValue: '1' }, { integerValue: '2' }] } }, noteChecks: { mapValue: { fields: Object.fromEntries(Object.entries(checks).map(([line, by]) => [line, text(by)])) } }, ...more } })
const dialog = (kind = 'direct') => ({ accountUid: uid, participantNames: {}, summary: { id: chatId, kind, participantUids: [uid, 'u2'] } }) as never

test('what of a note goes: its boxes by their line, none inside a block of code, nothing past the server\'s bounds', () => {
  assert.deepEqual(noteToSend(' 장보기\n둘 ', body), { title: '장보기 둘', body, lines: [1, 2, 6] })
  assert.equal(noteToSend('가', 'a\r\n- [ ] b')!.body, 'a\n- [ ] b'); assert.deepEqual(noteToSend('가', '그냥 글')!.lines, [])
  assert.equal(noteToSend('가', ' \n'), null); assert.equal(noteToSend('가', 'x'.repeat(10_001)), null); assert.equal(noteToSend('가', Array(101).fill('- [ ] a').join('\n')), null)
  assert.equal(sentNote({ title: '가' }), undefined); assert.equal(sentNote(undefined), undefined); assert.deepEqual(sentNote({ title: '', body: '- [ ] a' })!.lines, [0])
  assert.deepEqual(noteWire(noteToSend('', '글')), { noteTitle: '', noteBody: '글' }); assert.deepEqual(noteWire(undefined), {})
  assert.equal(noteFields('가', '- [ ] a\n글', [1]), null, 'a line that is no box'); assert.equal(noteFields('가', '- [ ] a', [0, 0]), null)
})

test('a note on its way has what was done in it done by its sender', () => {
  const { note } = noteOfWire(noteWire(noteToSend('장보기', body)), uid); assert.deepEqual(note!.checks, { 1: uid }); assert.equal(checksDone(note!), 1)
  assert.deepEqual(noteOfWire({}, uid), {})
})

test('the message\'s identity has the note in it, as the server\'s has; a text without one is as it was', () => {
  const wire = { id: 'A', chatId, senderId: uid, type: 'text', text: '글', isSilent: false, isEncrypted: false, protocolVersion: 2 } as never
  const plain = textDigest(wire), noted = textDigest({ ...(wire as object), ...noteWire(noteToSend('가', '- [ ] a')) } as never)
  assert.match(plain, /^[0-9a-f]{64}$/); assert.notEqual(noted, plain); assert.equal(textDigest({ ...(wire as object) } as never), plain); assert.equal(createHash('sha256').update('').digest('hex').length, plain.length)
})

test('a message with a note is read as one, and any other is its words', () => {
  const message = decodeMessage(noteDoc({ 1: 'u2', 7: 'u2' }) as never, dialog())!
  assert.deepEqual(noteOf(message), { title: '장보기', body: '살 것\n- [ ] 우유\n- [ ] 달걀', lines: [1, 2], checks: { 1: 'u2' } }); assert.equal(message.text, '장보기\n살 것\n☐ 우유')
  assert.deepEqual(messageNote({ noteBody: text('글'), noteLines: { arrayValue: { values: [{ integerValue: '0' }] } } } as never), {}, 'a field the server never writes leaves the words')
  assert.equal(noteOf(decodeMessage({ ...noteDoc(), fields: { ...noteDoc().fields, noteBody: { integerValue: '3' } } } as never, dialog())!), null)
})

test('kept for this account alone: a line done by someone keeps that name, one done here is mine, one undone has none', () => {
  assert.deepEqual(checksOver({ 1: 'u2', 2: 'u2' }, { 1: true, 2: false, 5: true }, uid), { 1: 'u2', 5: uid })
  const doc = { name: `${documents}/chats/${chatId}/senderOnly/checks_${uid}_${messageId}`, updateTime: stamp, fields: { kind: text('checks'), senderId: text(uid), messageId: text(messageId), checks: { mapValue: { fields: { 1: { booleanValue: true }, 2: { booleanValue: false }, 3: text('x') } } } } } as never
  assert.deepEqual(heldChecks(doc, uid)!.checks, { 1: true, 2: false }); assert.equal(heldChecks(doc, 'u2'), null); assert.equal(heldMessage(doc, uid), null, 'never a message'); assert.equal(heldReactions(doc, uid), null)
})

test('what a window asks for is checked: line numbers as they are written, yes or no, up to a hundred', () => {
  assert.deepEqual(noteCheckSelection({ 12: false, 3: true }), { 3: true, 12: false })
  for (const odd of [{}, { '03': true }, { a: true }, { 3: 1 }, [true], null, Object.fromEntries(Array.from({ length: 101 }, (_, n) => [n, true]))]) assert.throws(() => noteCheckSelection(odd))
  assert.deepEqual(actionRequest({ id: 'a1', messageId, version, kind: 'note-checks', checks: { 1: true } }), { id: 'a1', messageId, version, kind: 'note-checks', checks: { 1: true } })
})

const fetched = globalThis.fetch
afterEach(() => { globalThis.fetch = fetched })
const answering = (answer: (data: Record<string, unknown>) => { status: number; body: object } | Error): Record<string, unknown>[] => {
  const sent: Record<string, unknown>[] = []
  globalThis.fetch = (async (_url: string, init: { body: string }) => { const data = JSON.parse(init.body).data as Record<string, unknown>; sent.push(data); const got = answer(data); if (got instanceof Error) throw got
    return new Response(JSON.stringify(got.body), { status: got.status, headers: { 'Content-Type': 'application/json' } }) }) as never
  return sent
}
const fine = (data: Record<string, unknown>) => ({ status: 200, body: { result: { ok: true, chatId: data.chatId, messageId: data.messageId, noteChecks: {}, changed: true } } })
const refused = () => ({ status: 400, body: { error: { status: 'FAILED_PRECONDITION', message: 'NOT_A_CHECKLIST' } } })
const auth = () => ({ signal: new AbortController().signal, authorize: async () => ({ idToken: 'id', appCheckToken: 'check' }) })

test('the call names the state wanted and who asks; a refusal is final, a line that is gone is not', async () => {
  const live = new AbortController().signal, sent = answering(fine)
  await setNoteChecks(auth() as never, uid, chatId, messageId, { 1: true, 2: false }, live); assert.deepEqual(sent, [{ chatId, messageId, checks: { 1: true, 2: false }, expectedUid: uid }])
  answering(refused); await assert.rejects(setNoteChecks(auth() as never, uid, chatId, messageId, { 1: true }, live), error => error instanceof MessageMutationFailure && error.definitive === true)
  await assert.rejects(setNoteChecks({ ...auth(), authorize: async () => { throw new Error('offline') } } as never, uid, chatId, messageId, { 1: true }, live), NotEmitted)
})

function queue(doc: () => object = () => noteDoc()) {
  const db = new Database(':memory:')
  db.exec(`CREATE TABLE message_actions (sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, chat_id TEXT NOT NULL, message_id TEXT NOT NULL, digest TEXT NOT NULL, payload TEXT, state TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '');
    CREATE UNIQUE INDEX action_pending ON message_actions(chat_id,message_id) WHERE state IN ('queued','uncertain');`)
  const store = async <T>(command: MessageActionCommand): Promise<T> => executeMessageAction(db, command) as T
  let line = true
  const credentials = { signal: new AbortController().signal, authorize: async () => { if (!line) throw new Error('offline'); return { idToken: 'id', appCheckToken: 'check' } }, sender: { ready: true } }
  const context = () => ({ ready: true, reader: { query: async () => [doc()] }, dialogs: new Map([[chatId, dialog()]]) })
  const actions = new MessageActions(uid, credentials as never, store as never, context as never, () => {})
  const shown = decodeMessage(noteDoc() as never, dialog())!
  return { actions, rows: () => executeMessageAction(db, { kind: 'action-list' }) as StoredMessageAction[], close: () => actions.close(), offline: (gone: boolean) => { line = !gone },
    check: (id: string, checks: Record<string, boolean>) => actions.enqueue(chatId, { id, messageId, version: shown.version, kind: 'note-checks', checks }, shown),
    react: (id: string) => actions.enqueue(chatId, { id, messageId, version: shown.version, kind: 'reaction', reactions: ['👍'] }, shown), shown }
}
const until = async (done: () => boolean): Promise<void> => { const from = Date.now(); while (!done() && Date.now() - from < 5000) await new Promise(resolve => setTimeout(resolve, 5)); assert.ok(done(), 'waited five seconds') }

test('lines pressed without a line to the server wait, go as one with each as pressed last, and do not hold a reaction', async () => {
  const sent = answering(fine), h = queue(); h.offline(true)
  await h.check('a1', { 1: true }); await until(() => h.rows().length === 1); await h.check('a2', { 2: true }); await h.check('a3', { 1: false }); await h.react('r1')
  assert.deepEqual(h.rows().map(row => [row.kind, row.messageId, row.checks ?? null]), [['note-checks', messageId, { 1: false, 2: true }], ['reaction', messageId, null]]); assert.equal(sent.length, 0)
  h.offline(false); h.actions.retryNow(); await until(() => sent.some(each => each.checks))
  assert.deepEqual(sent.filter(each => each.checks), [{ chatId, messageId, checks: { 1: false, 2: true }, expectedUid: uid }]); await h.close()
})

test('others checking meanwhile do not stop it, a refusal ends it with its words, and the same thing found done is not sent again', async () => {
  let sent = answering(fine), h = queue(() => ({ ...noteDoc({ 2: 'u2' }), updateTime: { seconds: '1790121999', nanos: 0 } }))
  await h.check('a1', { 1: true }); await until(() => sent.length === 1 && !h.rows().length); await h.close()
  sent = answering(refused); h = queue(); await h.check('b1', { 1: true }); await until(() => h.rows()[0]?.state === 'failed'); assert.equal(sent.length, 1); assert.ok(h.rows()[0]!.reason); await h.close()
  // The answer was lost, and the message says it was done.
  let there = false; sent = answering(() => { there = true; return new Error('cut') }); h = queue(() => noteDoc(there ? { 1: uid } : {})); await h.check('c1', { 1: true }); await until(() => !h.rows().length); assert.equal(sent.length, 1); await h.close()
})

test('a text with no box takes no check, and a note is not edited', async () => {
  const h = queue(), plain = { ...h.shown, note: undefined }, mine = { ...h.shown, senderId: uid }
  await assert.rejects(h.actions.enqueue(chatId, { id: 'a1', messageId, version: h.shown.version, kind: 'note-checks', checks: { 1: true } }, plain as never))
  await assert.rejects(h.actions.enqueue(chatId, { id: 'a2', messageId, version: h.shown.version, kind: 'edit', text: '다른 글' }, mine)); await h.close()
})
