import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import './electron-stub'
import { decodeHistoryClears } from '../../src/main/accounts/hidden-chats'
import { PinnedMessages } from '../../src/main/accounts/pinned-messages'
import { documents, type FirestoreDocument, type ReadDialog } from '../../src/main/network/firestore-values'
import { executeMessageBookmark, restoredPinTable, type MessageBookmarkCommand } from '../../src/main/storage/message-bookmark-table'

// contracts/1182-restore-chat-deleted-for-both.md, 12-28 11:32: had back for this account alone (one side blocks the other), a chat's pins are in `sees.pins`.
// Without them the bar would stay away, and the person could tell by it that they were blocked.
const settle = (): Promise<void> => new Promise(done => setTimeout(done, 5))
const time = (seconds: number) => ({ timestampValue: { seconds: String(seconds), nanos: 5000 } })
const clear = (restoredAt: number | null, pins?: unknown[]): FirestoreDocument => ({ name: `${documents}/users/me/historyClears/chat_c1`, updateTime: { seconds: '1', nanos: 0 }, fields: { kind: { stringValue: 'chat' }, roomId: { stringValue: 'c1' }, cutoff: time(0), removeRow: { booleanValue: false },
  ...(restoredAt === null ? {} : { restoredAt: time(restoredAt) }), sees: { mapValue: { fields: { cutoff: time(50), before: { nullValue: null }, ...(pins ? { pins: { arrayValue: { values: pins } } } : {}) } } } } }) as unknown as FirestoreDocument
const word = (id: string) => ({ stringValue: id })
const store = () => {
  const db = new Database(':memory:'); db.exec(`CREATE TABLE message_bookmarks (chat_id TEXT NOT NULL, message_id TEXT NOT NULL, created_at REAL NOT NULL, scope INTEGER NOT NULL DEFAULT 1, PRIMARY KEY(chat_id, message_id)); ${restoredPinTable}`)
  const state = { asked: 0, broken: false }
  const run = async (command: MessageBookmarkCommand): Promise<unknown> => { if (command.kind === 'bookmarks-restored') { state.asked++; if (state.broken) throw new Error('store') } return executeMessageBookmark(db, command) }
  return { state, run, here: () => executeMessageBookmark(db, { kind: 'bookmarks-read', chatId: 'c1', all: true }), mine: () => executeMessageBookmark(db, { kind: 'bookmarks-read', chatId: 'c1' }) }
}
const room = { summary: { id: 'c1', kind: 'direct', pinnedForAll: [] } } as unknown as ReadDialog
const device = (run: (command: MessageBookmarkCommand) => Promise<unknown>): PinnedMessages => new PinnedMessages(new AbortController().signal, run as never, () => {})
const told = (pins: PinnedMessages, doc: FirestoreDocument): Promise<void> => { pins.putBack(decodeHistoryClears([doc], 'me').chats); return settle() }

test('the pins come with the restore, a word that is no message id is left out, and with none there is no field', () => {
  assert.deepEqual(decodeHistoryClears([clear(90, [word('p1'), word('no/id'), { integerValue: '1' }, word('p2')])], 'me').chats.get('c1')!.sees!.pins, ['p1', 'p2'])
  for (const pins of [undefined, []]) assert.equal('pins' in decodeHistoryClears([clear(90, pins)], 'me').chats.get('c1')!.sees!, false)
})
test('they are put back on this device once for a restore: one taken down stays down, also after a new start; a later restore puts its own back', async () => {
  const kept = store(); let pins = device(kept.run)
  pins.bind(room, { watch: () => () => {} } as never); await settle()
  await told(pins, clear(90, [word('p1'), word('p2')])); assert.deepEqual([kept.here(), kept.mine()], [['p1', 'p2'], []]); assert.equal(pins.forAllHere('c1', 'p1'), true, 'the open room has them at once')
  await pins.setForAllHere('c1', 'p1', false); await told(pins, clear(90, [word('p1'), word('p2')])); assert.deepEqual([kept.here(), kept.state.asked], [['p2'], 1])
  pins = device(kept.run); await told(pins, clear(90, [word('p1'), word('p2')])); assert.deepEqual([kept.here(), kept.state.asked], [['p2'], 2])
  await told(pins, clear(120, [word('p1')])); assert.deepEqual(new Set(kept.here() as string[]), new Set(['p1', 'p2']))
})
test('a store that did not answer is asked again by the next word; a chat not had back has none', async () => {
  const kept = store(), pins = device(kept.run); kept.state.broken = true
  await told(pins, clear(90, [word('p1')])); assert.deepEqual(kept.here(), []); kept.state.broken = false; await told(pins, clear(90, [word('p1')])); assert.deepEqual(kept.here(), ['p1'])
  const other = store(); await told(device(other.run), clear(null, [word('p1')])); assert.equal(other.state.asked, 0)
})
test('where it stands: with the clears as they come, and gone with the account', () => {
  assert.match(readFileSync('src/main/accounts/session.ts', 'utf8'), /this\.pins\.putBack\(mine\.chats\)\n\s+if \(this\.hiddenChats\.setServer\(mine\.chats\)/)
  const worker = readFileSync('src/main/storage/delivery-worker.ts', 'utf8'); assert.equal(worker.split('DELETE FROM restored_pins;').length, 3); assert.match(worker, /\$\{restoredPinTable\};/)
})
