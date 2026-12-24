import assert from 'node:assert/strict'
import { test } from 'node:test'
import { MessageSearch } from '../../src/main/accounts/message-search'
import { KeptSharedMedia } from '../../src/main/accounts/kept-shared-media'
import type { FirestoreReader, WatchEvents } from '../../src/main/network/firestore-rpc'
import { documents, type FirestoreDocument, type ReadDialog } from '../../src/main/network/firestore-values'
import type { SharedMediaFilter } from '../../src/shared/search'

// #479 ⑤ (12-21, reports/desktop/2026-12-21-479-5-tabs-kept.md): switching media ↔ files while the media tab was still scanning
// lost its rows (kept only once its scan was done), so each switch scanned from nothing. tdesktop's Storage::SharedMedia holds
// a list per kind for each peer for the session (storage_shared_media.h:271-304) and answers from it first, asking the server
// only for what is missing (data_shared_media.cpp:121-134 · :187-195) — what it read is never dropped for a read under way.
const dialogOf = (chatId: string) => ({ summary: { id: chatId, version: '1:0', kind: 'direct', title: 'peer', participantUids: ['me', 'peer'], top: null },
  cutoff: null, participantNames: { me: '나', peer: '상대' }, accountUid: 'me' } as unknown as ReadDialog)
const photo = (chatId: string, id: string, at: number): FirestoreDocument => ({
  name: `${documents}/chats/${chatId}/messages/${id}`, updateTime: { seconds: '5', nanos: 0 },
  fields: { createdAt: { timestampValue: { seconds: String(1_750_000_000 + at), nanos: 0 } }, senderId: { stringValue: 'peer' }, status: { stringValue: 'sent' },
    type: { stringValue: 'image' }, mediaUrl: { stringValue: `https://firebasestorage.googleapis.com/v0/b/talky-a38c3.appspot.com/o/chat_media%2F${chatId}%2F${id}.jpg?alt=media` } }
} as unknown as FirestoreDocument)

test('#479 ⑤ a media tab still scanning gives the rows it holds to keep', () => {
  const never = { query: () => new Promise(() => {}), watch: (_t: unknown, _s: AbortSignal, _e: WatchEvents) => () => {} } as unknown as FirestoreReader
  const Seeded = MessageSearch as unknown as new (...args: unknown[]) => MessageSearch
  let revision = 0
  const search = new Seeded('s1', dialogOf('c1'), '', never, () => {}, () => ++revision, 'media', () => false, undefined, [photo('c1', 'a', 2), photo('c1', 'b', 1)])
  void search.more()
  assert.equal(search.snapshot.status, 'loading')
  assert.deepEqual(search.keptRows()?.map(doc => doc.name.split('/').at(-1)), ['a', 'b'], 'kept while the scan is under way')
  search.close()
})

test('#479 ⑤ every tab of the rooms in use stays kept — three tabs of four rooms', () => {
  const kept = new KeptSharedMedia()
  const tabs: SharedMediaFilter[] = ['media', 'files', 'links']
  for (const chat of ['c1', 'c2', 'c3', 'c4']) for (const tab of tabs) kept.keep(dialogOf(chat), tab, [photo(chat, `${chat}-${tab}`, 1)])
  for (const chat of ['c1', 'c2', 'c3', 'c4']) for (const tab of tabs) assert.equal(kept.take(dialogOf(chat), tab).docs.length, 1, `${chat} ${tab}`)
})
