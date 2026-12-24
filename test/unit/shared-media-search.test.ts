import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { MessageSearch } from '../../src/main/accounts/message-search'
import type { FirestoreReader, WatchEvents } from '../../src/main/network/firestore-rpc'
import { documents, type FirestoreDocument, type ReadDialog } from '../../src/main/network/firestore-values'
import { sharedMediaQuery, sharedMediaSearchable } from '../../src/shared/search'

// backlog #77 (Desktop's part, review 11-27 19:4x): the chat info's «파일» and «링크» tabs take a search, as Telegram's
// Shared Media does for files and links (tdesktop data_shared_media.cpp:88-96 SharedMediaAllowSearch: File, Link —
// not photos and videos; info_controller.cpp:459-506 puts the search field on those sections; the query goes to the
// list after 200 ms, data_search_controller.cpp:25 · :582-598; nothing found says «No files found» / «No shared links
// found», info_media_empty_widget.cpp:66-75).

const chatId = 'chat1'
const dialog = { summary: { id: chatId, version: '1:0', kind: 'direct', title: 'peer', participantUids: ['me', 'peer'], top: null },
  cutoff: null, participantNames: { me: '나', peer: '상대' }, accountUid: 'me' } as unknown as ReadDialog
const doc = (id: string, at: number, fields: Record<string, unknown>): FirestoreDocument => ({
  name: `${documents}/chats/${chatId}/messages/${id}`, updateTime: { seconds: '5', nanos: 0 },
  fields: { createdAt: { timestampValue: { seconds: String(1_750_000_000 + at), nanos: 0 } }, senderId: { stringValue: 'peer' }, status: { stringValue: 'sent' }, ...fields }
} as unknown as FirestoreDocument)
const file = (id: string, at: number, name: string) => doc(id, at, { type: { stringValue: 'file' }, fileName: { stringValue: name },
  mediaUrl: { stringValue: `https://firebasestorage.googleapis.com/v0/b/talky-a38c3.appspot.com/o/chat_files%2F${chatId}%2F${id}.pdf?alt=media` } })
const rows = [
  doc('t1', 9, { type: { stringValue: 'text' }, text: { stringValue: '회의 자료 example.com/meeting' } }),
  doc('t2', 8, { type: { stringValue: 'text' }, text: { stringValue: '사진 모음 photos.example.org/album' } }),
  file('f1', 7, '계약서 최종.pdf'),
  file('f2', 6, 'Report-2026.PDF'),
]
const reader = {
  query: async () => rows,
  watch: (_target: unknown, _signal: AbortSignal, events: WatchEvents) => { queueMicrotask(() => { events.snapshot(new Map()); events.state('ready') }); return () => {} }
} as unknown as FirestoreReader
async function found(filter: 'files' | 'links', query: string): Promise<string[]> {
  let revision = 0
  const search = new MessageSearch('s1', dialog, query, reader, () => {}, () => ++revision, filter)
  try { return (await search.more()).hits.map(hit => hit.id) } finally { search.close() }
}

test('files and links take a search; photos and videos do not (SharedMediaAllowSearch)', () => {
  assert.equal(sharedMediaSearchable('media'), false)
  assert.equal(sharedMediaSearchable('files'), true)
  assert.equal(sharedMediaSearchable('links'), true)
  assert.equal(sharedMediaSearchable('voice'), false)
})

test('the search words: may be empty (the whole tab), trimmed and folded as a chat search\'s, at most 200 characters', () => {
  assert.equal(sharedMediaQuery(undefined), '')
  assert.equal(sharedMediaQuery(''), '')
  assert.equal(sharedMediaQuery('  계약   서 '), '계약 서')
  assert.throws(() => sharedMediaQuery('a'.repeat(201)), /200자/)
  assert.throws(() => sharedMediaQuery(42), /200자/)
})

test('«파일» keeps the files whose name has the words, in any case; empty words keep them all', async () => {
  assert.deepEqual(await found('files', ''), ['f1', 'f2'])
  assert.deepEqual(await found('files', '계약'), ['f1'])
  assert.deepEqual(await found('files', 'report'), ['f2'])
  assert.deepEqual(await found('files', '없는 이름'), [])
})

test('«링크» keeps the links whose address or message has the words', async () => {
  assert.deepEqual(await found('links', ''), ['t1', 't2'])
  assert.deepEqual(await found('links', 'album'), ['t2'], 'by the address')
  assert.deepEqual(await found('links', '회의'), ['t1'], 'by the message around it')
})

test('the panel: a search field on «파일» and «링크», sent after 200 ms, and its own empty words', () => {
  const panel = readFileSync('src/renderer/src/info/shared-media.tsx', 'utf8')
  assert.match(panel, /const sharedSearchDelay = 200/)
  assert.match(panel, /\{sharedMediaSearchable\(filter\) && <SearchField /)
  assert.match(panel, /window\.morse\.sharedMedia\(accountUid, chatId, id, filter, applied\)/)
  assert.match(panel, /\}, \[accountUid, chatId, filter, applied(?:, attempt)?\]\)/)
  assert.match(panel, /applied \? emptySearch\[filter\] : empty\[filter\]/)
  assert.match(panel, /files: tr\('찾는 파일이 없습니다\.'\), links: tr\('찾는 링크가 없습니다\.'\)/)
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /sharedMedia\(chatId: string, id: string, filter: SharedMediaFilter, query = ''\): Promise<SearchSnapshot>/)
  assert.match(session, /const words = sharedMediaSearchable\(filter\) \? query : ''[\s\S]{0,400}new MessageSearch\(id, \{ \.\.\.dialog \}, words, this\.reader/)
  const main = readFileSync('src/main/index.ts', 'utf8')
  assert.match(main, /sharedMedia\(identifier\(chatId\), identifier\(id\), sharedMediaFilter\(filter\), sharedMediaQuery\(query\)\)/)
  const preload = readFileSync('src/preload/index.ts', 'utf8')
  assert.match(preload, /sharedMedia: \(uid, chatId, id, filter, query\) => ipcRenderer\.invoke\('morse:shared-media', uid, chatId, id, filter, query\)/)
  for (const file of ['src/shared/i18n/en.json', 'src/shared/i18n/ru.json']) {
    const words = JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>
    for (const key of ['찾는 파일이 없습니다.', '찾는 링크가 없습니다.', '파일 검색', '링크 검색']) assert.ok(words[key], `${file}: ${key}`)
  }
})
