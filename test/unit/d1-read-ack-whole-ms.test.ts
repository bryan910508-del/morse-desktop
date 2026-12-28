import assert from 'node:assert/strict'
import { test } from 'node:test'
import { committedReadAck } from '../../src/main/network/contracts'

// D1 (reports/server/2026-11-14-1217-self-review-2.md §4, review 00:48): the server keeps and answers a read position in
// whole milliseconds — lastReadAt is Timestamp.toMillis() (talky-shared/morse-read-marker.js:24 · :219), which floors the
// nanoseconds (@google-cloud/firestore timestamp.js:220-221). Desktop asked with the message's own time, fractional
// milliseconds (readCursor → positionMilliseconds, model.ts:1103-1105). A message written before 10-09 B241 with
// microseconds (an old auto-delete line, a channel post's copy) was refused when first read — and when read again — as
// «읽음 응답의 위치가 요청과 일치하지 않습니다», and the room stopped reading. tdesktop takes the read position the server
// answers (History::inboxRead with the server's max_id). Now the answer is checked in the server's own unit, and the
// position it gives is the one kept.
const chatId = 'chat1', readerId = 'me'
const target = { seconds: 1_750_000_000, nanoseconds: 123_456_789, id: 'm1' }
const ack = (fields: Record<string, unknown>) => ({ ok: true, persistedByServer: true, chatId, readerId, alreadyExisted: false, lastReadAt: 1_750_000_000_123, unreadCount: 0, messageId: 'm1', ...fields })

test('a message with microseconds is read: the server answers its whole millisecond', () => {
  assert.deepEqual(committedReadAck(ack({}), chatId, readerId, target), { cursor: { at: 1_750_000_000_123, id: 'm1' }, unreadCount: 0, alreadyExisted: false })
  assert.deepEqual(committedReadAck(ack({ alreadyExisted: true }), chatId, readerId, target).cursor, { at: 1_750_000_000_123, id: 'm1' }, 'read again')
  assert.deepEqual(committedReadAck(ack({ alreadyExisted: true, lastReadAt: 1_750_000_000_200, messageId: 'm9' }), chatId, readerId, target).cursor, { at: 1_750_000_000_200, id: 'm9' }, 'already further')
})

test('an answer that is not the message asked for, or is behind it, is still refused', () => {
  assert.throws(() => committedReadAck(ack({ messageId: 'm2' }), chatId, readerId, target), /저장됐는지 확인하지 못했어요/)
  assert.throws(() => committedReadAck(ack({ lastReadAt: 1_750_000_000_122 }), chatId, readerId, target), /저장됐는지 확인하지 못했어요/, 'a millisecond early')
  assert.throws(() => committedReadAck(ack({ alreadyExisted: true, lastReadAt: 1_750_000_000_122, messageId: 'm0' }), chatId, readerId, target), /저장됐는지 확인하지 못했어요/, 'stored behind')
  // A whole-millisecond message stays as it was.
  const whole = { seconds: 1_750_000_000, nanoseconds: 123_000_000, id: 'm1' }
  assert.deepEqual(committedReadAck(ack({}), chatId, readerId, whole).cursor, { at: 1_750_000_000_123, id: 'm1' })
  // The last nanoseconds of a millisecond: 999.999999 ms added as a fraction rounds up into the next millisecond in a
  // double; the server floors to …999.
  const edge = { seconds: 1_750_000_000, nanoseconds: 999_999_999, id: 'm1' }
  assert.deepEqual(committedReadAck(ack({ lastReadAt: 1_750_000_000_999 }), chatId, readerId, edge).cursor, { at: 1_750_000_000_999, id: 'm1' })
})
