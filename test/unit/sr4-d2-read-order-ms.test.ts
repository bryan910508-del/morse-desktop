import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { readCursor } from '../../src/shared/read-receipts'
import { unreadCandidate } from '../../src/shared/unread-entry'
import { inquiryReadTarget } from '../../src/main/accounts/channel-inquiries'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'
import type { ChatMessage } from '../../src/shared/model'

// Self-review 4 D2 (server self-review 2 §4, review 09:3x): one read order for the three apps and the server — whole
// milliseconds, then the id. The server keeps and compares read positions as Timestamp.toMillis() (floored) and the id
// (talky-shared morse-read-marker.js compareReadPosition, morse-release-authority.js markMorseInquiryRead); Android
// ReadOrder (0e756e13) and iOS's inquiry room (a8daec19) went to the same. Desktop compared a message's fractional time:
// a message written with microseconds (before 10-09 B241) in the read position's millisecond with a smaller id was read
// for the server and unread here (the divider a line early), and in an inquiry room two such messages were ordered by the
// fraction, so the one the server counts as newer was not read. The history's own order of rows stays nanoseconds.
const base = 1_750_000_000

test('a read position is whole milliseconds, then the id — the last nanoseconds of a millisecond too', () => {
  assert.deepEqual(readCursor({ seconds: base, nanoseconds: 123_456_789, id: 'm1' }), { at: base * 1000 + 123, id: 'm1' })
  assert.deepEqual(readCursor({ seconds: base, nanoseconds: 999_999_999, id: 'm1' }), { at: base * 1000 + 999, id: 'm1' })
})

test('a message in the read position\'s millisecond is read or not as the server counts it', () => {
  const message = (id: string, nanoseconds: number) => ({ id, senderId: 'peer', readEligible: true, kind: 'text', position: { seconds: base, nanoseconds, id } }) as unknown as ChatMessage
  const cursor = { at: base * 1000 + 123, id: 'm5' }
  assert.equal(unreadCandidate(message('m3', 123_900_000), cursor, 'me'), false, 'same millisecond, smaller id: read')
  assert.equal(unreadCandidate(message('m7', 123_100_000), cursor, 'me'), true, 'same millisecond, larger id: unread')
})

test('an inquiry room reads in the server\'s order: whole milliseconds, then the id', () => {
  const doc = (id: string, nanos: number): FirestoreDocument => ({
    name: `${documents}/channelInquiries/inq1/messages/${id}`, updateTime: { seconds: '1', nanos: 0 },
    fields: { senderId: { stringValue: 'peer' }, createdAt: { timestampValue: { seconds: String(base), nanos } }, text: { stringValue: id }, type: { stringValue: 'text' } }
  } as unknown as FirestoreDocument)
  const rows = [doc('a', 900_000), doc('b', 100_000)]
  const a = inquiryReadTarget(rows, 'me', { seenId: 'a', atBottom: false }, null)
  assert.deepEqual(a, { at: base * 1000, id: 'a' }, 'a read to a: its place in whole milliseconds')
  assert.equal(inquiryReadTarget(rows, 'me', { seenId: 'b', atBottom: false }, a)?.id, 'b', 'b is after a for the server')
  assert.equal(inquiryReadTarget(rows, 'me', { seenId: 'a', atBottom: true }, null)?.id, 'b', 'the newest is b')
  const source = readFileSync('src/main/accounts/channel-inquiries.ts', 'utf8')
  assert.match(source, /items\.sort\(\(a, b\) => wholeMs\(a\.createdAt\) - wholeMs\(b\.createdAt\) \|\| \(a\.id < b\.id \? -1 : a\.id > b\.id \? 1 : 0\)\)/)
  const panel = readFileSync('src/renderer/src/channels/channel-inquiry-panel.tsx', 'utf8')
  assert.match(panel, /if \(!seen \|\| Math\.floor\(item\.createdAt \?\? 0\) >= Math\.floor\(seen\.createdAt \?\? 0\)\) seen = item/)
})
