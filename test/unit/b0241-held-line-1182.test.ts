import assert from 'node:assert/strict'
import { mock, test } from 'node:test'
import './electron-stub'
import { AccountSession } from '../../src/main/accounts/session'
import type { HistoryClearSession } from '../../src/main/accounts/history-clears'
import { FirestoreReader } from '../../src/main/network/firestore-rpc'
import { beforeMyLine, decodeDialog, documents, ReadFailure, type FirestoreDocument } from '../../src/main/network/firestore-values'
import { OutboxPump } from '../../src/main/messaging/outbox'

// #1182 (contracts/1182-restore-chat-deleted-for-both.md §3 ㉠ ㉡): for the days a deletion for everyone can be had back, the server holds the room's boundary: a list of its
// messages that begins before it is refused whole, and a message asked for by its number that is not there is refused, not absent.
const chat = 'c1', base = 1_790_000_000, at = (seconds: number, nanos = 0) => ({ timestampValue: { seconds: String(base + seconds), nanos } })
const text = (value: string) => ({ stringValue: value }), map = (fields: object) => ({ mapValue: { fields } })
const room = (fields: object, line?: Parameters<typeof decodeDialog>[2]) => decodeDialog({ name: `${documents}/chats/${chat}`, updateTime: { seconds: '1', nanos: 0 }, fields: { participantUids: { arrayValue: { values: [text('me'), text('ann')] } },
  participantInfo: map({ me: map({ displayName: text('나') }), ann: map({ displayName: text('안나') }) }), type: text('direct'), createdAt: at(0), lastMessage: text('안녕'), lastMessageId: text('m9'), lastMessageAt: at(9), ...fields } } as never, 'me', line)
const refused = () => new ReadFailure('permission', 'PERMISSION_DENIED'), signal = new AbortController().signal

test('a second deletion looks for the newest message from after the room\'s own boundary, to the nanosecond', async () => {
  const session = AccountSession.prototype as unknown as { historyClearSession(this: unknown, auth: unknown): HistoryClearSession }, wheres: string[] = []
  const query = mock.method(FirestoreReader.prototype, 'query', async (_parent: string, asks: { where: unknown }) => { wheres.push(JSON.stringify(asks.where)); return [{ name: `${documents}/chats/${chat}/messages/m9`, fields: { createdAt: at(9) } }] })
  try {
    const look = (dialog: unknown, mine: boolean) => session.historyClearSession.call({ held: { newest: async () => null }, hiddenChats: { joinLine: () => null }, index: new Map([[chat, dialog]]) }, { signal } as never).newest(chat, { seconds: base + 9, nanoseconds: 0 }, signal, mine)
    const line = room({ historyRevokedAt: at(4, 123_456_789) })
    // This account's own boundary, drawn already, is not what is asked from.
    assert.equal((await look({ ...line, cutoff: { id: '', seconds: base + 9, nanoseconds: 0 } }, true))?.id, 'm9')
    assert.match(wheres[0]!, /"op":"GREATER_THAN","value":\{"timestampValue":\{"seconds":"1790000004","nanos":123456789\}\}/)
    await look(line, false); assert.equal(wheres[1], wheres[0])
    // Had back for this account alone: from where it reads on now.
    await look(room({ historyRevokedAt: at(4) }, () => ({ id: '', seconds: base + 2, nanoseconds: 0 })), true); assert.match(wheres[2]!, /"GREATER_THAN","value":\{"timestampValue":\{"seconds":"1790000002"/)
    await look(room({}), true); assert.doesNotMatch(wheres[3]!, /GREATER_THAN/, 'a room never cleared: as before')
  } finally { query.mock.restore() }
})

test('a message that never arrived is «not there», and is sent again, also where the server refuses to say', async () => {
  const pump = OutboxPump.prototype as unknown as { reconcile(this: unknown, intent: unknown, signal: AbortSignal): Promise<string> }
  const look = (dialog: ReturnType<typeof room>, error: Error) => pump.reconcile.call({ uid: 'me', active: () => true, eligible: () => true, cancelled: new Set(), store: async () => {},
    context: () => ({ gone: (_id: string, reason: unknown) => beforeMyLine(dialog, reason), reader: { getDocument: async () => null, query: async (_room: string, asks: { from: { collectionId: string }[] }): Promise<FirestoreDocument[]> => { if (asks.from[0]!.collectionId === 'messages') throw error; return [] } } }) },
  { id: 'm1', chatId: chat, state: 'uncertain', wire: {} }, signal)
  assert.equal(await look(room({ historyRevokedAt: at(4) }), refused()), 'missing')
  assert.equal(await look(room({}), refused()), 'unavailable', 'a refusal of a room without a boundary says nothing of the message')
  assert.equal(await look(room({ historyRevokedAt: at(4) }), new ReadFailure('network')), 'unavailable', 'nor does a dropped line')
})
