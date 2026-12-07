import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { documents, messagesQuery, newerMessagesQuery, pageQuery, pageSize, type ReadDialog } from '../../src/main/network/firestore-values'

// Plan 2026-11-15-inquiry-older-pages S0 (review 13:4x): the row groups and the page query move out of the chat's
// history, unchanged, so an inquiry room's window uses them too. A chat's kept page is found by its query's text, so the
// queries must come out exactly as they did — keys in the same order.
const dialog = (cutoff: ReadDialog['cutoff']): ReadDialog => ({ summary: { id: 'c1' }, cutoff, participantNames: {}, accountUid: 'me' }) as unknown as ReadDialog
const at = (seconds: number, id: string) => ({ seconds, nanoseconds: 5, id })
const ts = (seconds: number) => ({ timestampValue: { seconds: String(seconds), nanos: 5 } })
const ref = (id: string) => ({ referenceValue: `${documents}/chats/c1/messages/${id}` })
const order = (direction: string) => [{ field: { fieldPath: 'createdAt' }, direction }, { field: { fieldPath: '__name__' }, direction }]
const after = (seconds: number) => ({ fieldFilter: { field: { fieldPath: 'createdAt' }, op: 'GREATER_THAN', value: ts(seconds) } })

test('S0: a chat\'s page queries are the same text as before', () => {
  assert.equal(JSON.stringify(messagesQuery(dialog(null))), JSON.stringify({ from: [{ collectionId: 'messages' }], orderBy: order('DESCENDING'), limit: { value: pageSize + 1 } }))
  assert.equal(JSON.stringify(messagesQuery(dialog(at(1, 'k')), at(9, 'b'))), JSON.stringify({ from: [{ collectionId: 'messages' }], orderBy: order('DESCENDING'), limit: { value: pageSize + 1 },
    where: after(1), startAt: { before: false, values: [ts(9), ref('b')] } }))
  assert.equal(JSON.stringify(newerMessagesQuery(dialog(at(1, 'k')), at(9, 'a'), 41)), JSON.stringify({ from: [{ collectionId: 'messages' }], orderBy: order('ASCENDING'), limit: { value: 41 },
    startAt: { before: false, values: [ts(9), ref('a')] }, where: after(1) }))
  assert.deepEqual(pageQuery(`${documents}/channelInquiries/q1`, at(9, 'b'), 'older', null, 121).startAt,
    { before: false, values: [ts(9), { referenceValue: `${documents}/channelInquiries/q1/messages/b` }] }, 'a room of its own under its own parent')
})

test('S0: the chat\'s history keeps its older rows through the shared row groups', () => {
  const reader = readFileSync('src/main/accounts/history-reader.ts', 'utf8')
  assert.match(reader, /import \{ RowGroups \} from '\.\/row-groups'/)
  assert.match(reader, /this\.rowGroups\.observe\(new Set\(\[\.\.\.this\.rows\.keys\(\)\]\.filter\(name => !live\.has\(name\)\)\)\)/)
  assert.doesNotMatch(reader, /private startGroup|interface RowGroup/)
})
