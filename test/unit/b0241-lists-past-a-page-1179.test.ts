import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { AccountToolsApi } from '../../src/main/api/account-tools'
import { allDocuments } from '../../src/main/network/all-documents'
import { documents, ReadFailure } from '../../src/main/network/firestore-values'
import type { AccountAuthorization } from '../../src/main/messaging/outbox'

// #1179: a list shown whole is read page by page. The reader takes 81 rows of one question and refuses the rest, as FirestoreReader.query does.
const text = (value: string) => ({ stringValue: value })
type Asked = { limit?: { value: number }; startAt?: { before: boolean; values: { referenceValue: string }[] }; from: { collectionId: string }[] }
function server(count: number, fields: (at: number) => object) {
  const asked: number[] = []
  const reader = { getDocument: async () => null, query: async (parent: string, query: Asked) => {
    const all = Array.from({ length: count }, (_, at) => ({ name: `${parent}/${query.from[0]!.collectionId}/p${String(at).padStart(4, '0')}`, fields: fields(at), updateTime: { seconds: '1', nanos: 0 } }))
    const after = query.startAt?.values[0]?.referenceValue, rest = after ? all.filter(row => query.startAt!.before ? row.name >= after : row.name > after) : all
    const rows = rest.slice(0, query.limit?.value ?? rest.length); asked.push(rows.length)
    if (rows.length > Math.max(81, query.limit?.value ?? 0)) throw new ReadFailure('data')
    return rows
  } }
  const api = new AccountToolsApi('me', { storageScope: 'me:here:1' } as unknown as AccountAuthorization, () => true)
  Object.assign(api, { read: (work: (from: unknown, signal: AbortSignal) => Promise<unknown>) => work(reader, new AbortController().signal) })
  return { api, reader, asked }
}

test('82 and 200 blocked people are all there, the last one first', async () => {
  for (const count of [0, 1, 79, 80, 81, 82, 160, 200]) {
    const { api } = server(count, at => ({ userId: text(`id${at}`), displayName: text(`사람 ${at}`), blockedAt: { timestampValue: { seconds: String(1000 + at), nanos: 0 } } })), rows = await api.blockedUsers()
    assert.equal(rows.length, count); assert.equal(new Set(rows.map(row => row.uid)).size, count); if (count) assert.equal(rows[0]!.displayName, `사람 ${count - 1}`)
  }
})
test('a channel\'s blocked people past a page, too', async () => {
  const { api } = server(200, at => ({ at: { timestampValue: { seconds: String(1000 + at), nanos: 0 } } })), rows = await api.inquiryBans('c1')
  assert.equal(rows.length, 200); assert.equal(rows[0]!.uid, 'p0199')
})
test('the devices and the folders ask the same way, and nothing of these is asked without a limit', async () => {
  const source = readFileSync('src/main/api/account-tools.ts', 'utf8')
  for (const list of ['blocked', 'signInSessions', 'folders', 'inquiryBans']) assert.match(source, new RegExp(`allDocuments\\(reader, [^\\n]*'${list}', signal\\)`), list)
  assert.doesNotMatch(source, /reader\.query\(/)
  const { asked, reader } = server(160, () => ({})); assert.equal((await allDocuments(reader as never, `${documents}/users/me`, 'folders', new AbortController().signal)).length, 160); assert.deepEqual(asked, [80, 80, 0])
})
test('one page that is refused is the whole list refused: no half of it is shown', async () => {
  const { api, reader } = server(200, () => ({})), query = reader.query; let turn = 0
  reader.query = async (...args) => { if (++turn === 2) throw new ReadFailure('network'); return query(...args) }
  await assert.rejects(api.blockedUsers())
})
test('in a room whose person is blocked nothing offers a reply, and one chosen before stands over nothing', () => {
  const panel = readFileSync('src/renderer/src/channels/channel-inquiry-panel.tsx', 'utf8')
  assert.match(panel, /reply: !item\.system && ready && !barred \? \{ label: tr\('답장'\)/); assert.match(panel, /if \(!ready \|\| item\.system \|\| barred\) return\n\s+setSelection\(null\); setReplyTo\(item\)/)
  assert.match(panel, /\{replyTo && \(!barred \|\| recording !== false\) && <div className="compose-bar">/)
})
