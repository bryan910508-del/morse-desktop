import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { MessageSearch } from '../../src/main/accounts/message-search'
import type { FirestoreReader, WatchEvents } from '../../src/main/network/firestore-rpc'
import { documents, type FirestoreDocument, type ReadDialog } from '../../src/main/network/firestore-values'
import type { SearchSnapshot } from '../../src/shared/model'

// #288 (review 14:2x, reports/desktop/2026-12-14-285-288-desktop-check.md): the profile «미디어» tab opened empty every
// time and filled only after up to five server pages. tdesktop draws the slice it holds first and asks the server for the
// rest behind it (data_shared_media.cpp:187-195 → :126); Desktop now keeps the room's last result and draws it at once.
const chatId = 'chat1'
const dialog = { summary: { id: chatId, version: '1:0', kind: 'direct', title: 'peer', participantUids: ['me', 'peer'], top: null },
  cutoff: null, participantNames: { me: '나', peer: '상대' }, accountUid: 'me' } as unknown as ReadDialog
const photo = (id: string, at: number): FirestoreDocument => ({
  name: `${documents}/chats/${chatId}/messages/${id}`, updateTime: { seconds: '5', nanos: 0 },
  fields: { createdAt: { timestampValue: { seconds: String(1_750_000_000 + at), nanos: 0 } }, senderId: { stringValue: 'peer' }, status: { stringValue: 'sent' },
    type: { stringValue: 'image' }, mediaUrl: { stringValue: `https://firebasestorage.googleapis.com/v0/b/talky-a38c3.appspot.com/o/chat_media%2F${chatId}%2F${id}.jpg?alt=media` } }
} as unknown as FirestoreDocument)
const watching = (events: WatchEvents) => { queueMicrotask(() => { events.snapshot(new Map()); events.state('ready') }); return () => {} }

test('#288 a shared media search started from the room\'s kept rows draws them before the server answers, and their pictures open', async () => {
  const kept = [photo('a', 3), photo('b', 2)]
  const seen: SearchSnapshot[] = []
  const never = { query: () => new Promise(() => {}), watch: (_t: unknown, _s: AbortSignal, events: WatchEvents) => watching(events) } as unknown as FirestoreReader
  let revision = 0
  const Seeded = MessageSearch as unknown as new (...args: unknown[]) => MessageSearch
  const search = new Seeded('s2', { ...dialog }, 'media', never, (snapshot: SearchSnapshot) => seen.push(snapshot), () => ++revision, 'media', () => false, undefined, kept)
  void search.more()
  assert.deepEqual(seen.at(-1)?.hits.map(hit => hit.id), ['a', 'b'], 'drawn while the server is still being read')
  assert.equal(seen.at(-1)?.status, 'loading', 'with the spinner under them')
  assert.ok(search.mediaResource({ accountUid: 'me', chatId, messageId: 'a', version: seen.at(-1)!.hits[0]!.message!.version, index: 0 } as never), 'a kept picture loads')
  search.close()
})

test('#288 a read of the server replaces the kept rows; rows already kept do not count against the 160 limit again', async () => {
  const kept = Array.from({ length: 160 }, (_, i) => photo(`k${i}`, 1000 - i))
  const page = kept.slice(0, 80)
  const reader = { query: async () => page, watch: (_t: unknown, _s: AbortSignal, events: WatchEvents) => watching(events) } as unknown as FirestoreReader
  let revision = 0
  const Seeded = MessageSearch as unknown as new (...args: unknown[]) => MessageSearch
  const search = new Seeded('s3', { ...dialog }, 'media', reader, () => {}, () => ++revision, 'media', () => false, undefined, kept)
  const snapshot = await search.more()
  assert.equal(snapshot.limited, false, 'the same 80 read again are not new rows')
  search.close()
})

test('#288 the session keeps a closed tab\'s rows per room and tab, starts the next one from them and forgets them on lock and close', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /keptSharedMedia/, 'a kept list')
  assert.match(session, /if \(locked\) \{ this\.keptHistories\.clear\(\); this\.keptSharedMedia\.clear\(\)[ ;]/, 'forgotten on lock')
  // #77 (as the March line): only a tab with no search words is kept, and only such a tab starts from kept rows.
  assert.match(session, /const kept = words \? \{ docs: \[\], place: null \} : this\.keptSharedMedia\.take\(dialog, filter\)/, 'no kept rows for search words')
  assert.match(readFileSync('src/main/accounts/message-search.ts', 'utf8'), /return this\.filter && !this\.value\.query && !this\.closed/, 'a search with words is not kept')
  assert.match(session, /this\.keptHistories\.clear\(\); this\.keptSharedMedia\.clear\(\); this\.settleListed\(false\)/, 'forgotten on close')
  assert.match(session, /this\.keptSharedMedia\.take\(dialog, filter\)/, 'the next tab starts from them')
  const panel = readFileSync('src/renderer/src/info/shared-media.tsx', 'utf8')
  assert.doesNotMatch(panel, /setValue\(null\)/, 'opening does not empty the tab first')
})
