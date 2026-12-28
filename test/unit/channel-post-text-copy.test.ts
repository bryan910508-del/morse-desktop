import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import * as share from '../../src/main/accounts/forward-media-share'
import { executeShareText } from '../../src/main/storage/forward-table'
import { AccountSession } from '../../src/main/accounts/session'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'
import { shareableChannelMetadata } from '../../src/main/accounts/channel-discovery-values'

// Backlog #37 ③ (reports/android/2026-11-27-plan-channel-forward-followups.md §3 ③, review 11-27 10:5x): a channel post of
// words alone went as the channel's link card. Telegram forwards a message without media as its words
// (Telegram-Android SendMessagesHelper f2908b14 :2336-2349 `newMsg.message = msgObj.messageOwner.message`; its `fwd_from`
// names the channel and the post, :2264-2268), and Android now sends the same (claude/android-channel-text-copy 9412a8b8,
// ChannelPostForward.textCopy): a plain text message of the post's words, trimmed, isForwarded, forwardSource
// {kind 'channel', roomId: the channel, messageId: the post} — the server writes the channel's header from it
// (talky-shared/morse-forward-info.js forwardInfoFor :65-67 → channelPostHeader). Nothing is shared for it, so the server
// is not asked, and a 1:1 not made yet takes it too, as it takes the card.
const take = <T>(name: string): T => {
  const value = (share as Record<string, unknown>)[name]
  assert.equal(typeof value, 'function', name)
  return value as T
}
const str = (value: string) => ({ stringValue: value })
const list = (values: unknown[]) => ({ arrayValue: { values } })
const words = { name: `${documents}/channels/ch1/posts/p1`, fields: { channelId: str('ch1'), visibility: str('public'), text: str('  공지 **굵게**\n') } } as unknown as FirestoreDocument
const pictured = { ...words, fields: { ...words.fields, mediaKeys: list([str('gs://talky-a38c3.firebasestorage.app/channel_posts/ch1/a.jpg')]), mediaTypes: list([str('image')]) } } as unknown as FirestoreDocument

test('a post of words alone goes as its words, trimmed as a copy\'s caption is; one with media, or no words, does not', () => {
  const wordsOf = take<(doc: FirestoreDocument, caption: string) => string | null>('channelPostWords')
  assert.equal(wordsOf(words, '  공지 **굵게**\n'), '공지 **굵게**')
  assert.equal(wordsOf(pictured, '공지'), null, 'media: the copies or the card')
  assert.equal(wordsOf({ ...words, fields: { ...words.fields, mediaKeys: list([]) } } as unknown as FirestoreDocument, '공지'), '공지', 'an empty media list is words alone')
  assert.equal(wordsOf(words, ' \n '), null, 'no words: the card')
  assert.equal(wordsOf(words, '__deleted__:x'), null, 'words a chat message cannot be: the card')
})

const me = 'RAk6me'
function db(): Database.Database {
  const value = new Database(':memory:')
  value.exec(`CREATE TABLE forward_receipts (operation_id TEXT PRIMARY KEY, request_digest TEXT NOT NULL, content_digest TEXT NOT NULL);
    CREATE TABLE forward_jobs (operation_id TEXT PRIMARY KEY, content TEXT NOT NULL, targets TEXT NOT NULL, next INTEGER NOT NULL DEFAULT 0, created_at REAL NOT NULL);
    CREATE TABLE intents (sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, chat_id TEXT NOT NULL, wire TEXT, digest TEXT NOT NULL, created_at REAL NOT NULL,
      state TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', upload TEXT, source BLOB, source_digest TEXT, upload_request_digest TEXT, forward_operation_id TEXT);`)
  return value
}
const rows = (value: Database.Database): Record<string, unknown>[] => (value.prepare('SELECT wire FROM intents ORDER BY sequence').all() as { wire: string }[]).map(row => JSON.parse(row.wire))
const card = '📢 [채널] 채널을 공유했어요\nhttps://talky-a38c3.web.app/channel/ch1/post/p1'
const channelText = { source: { channelId: 'ch1', postId: 'p1' }, text: '공지 **굵게**' }

test('the queue: every chosen chat, a 1:1 not made yet too, gets the words as a forwarded text message headed by the post', () => {
  const value = db()
  const request = { id: 'op1', targets: [{ chatId: 'c1', messageId: 'm1' }, { chatId: 'new1', messageId: 'm2', peerUid: 'u2' }] }
  executeShareText(value, me, { kind: 'enqueue-share-text', request, text: card, newChatAutoDelete: 86400, channelText } as never)
  const source = { kind: 'channel', roomId: 'ch1', messageId: 'p1' }
  // Android's textCopy payload, field for field: type text · the words · not silent · not encrypted · protocol 3 · forwarded
  // with the channel source; a new 1:1 carries the peer and the new chat's auto-delete as the card does.
  assert.deepEqual(rows(value), [
    { id: 'm1', chatId: 'c1', senderId: me, type: 'text', text: '공지 **굵게**', isSilent: false, isEncrypted: false, protocolVersion: 3, isForwarded: true, forwardSource: source },
    { id: 'm2', chatId: 'new1', senderId: me, type: 'text', text: '공지 **굵게**', isSilent: false, isEncrypted: false, protocolVersion: 3, isForwarded: true, forwardSource: source,
      peerUid: 'u2', chatType: 'direct', autoDeleteSeconds: 86400, autoDeleteMyOnly: false }])
  // Pressed again: the same operation is known and queues nothing more; other words are another operation's content.
  assert.equal(executeShareText(value, me, { kind: 'share-text-known', request } as never), true)
  executeShareText(value, me, { kind: 'enqueue-share-text', request, text: card, newChatAutoDelete: 86400, channelText } as never)
  assert.equal(rows(value).length, 2)
  assert.throws(() => executeShareText(value, me, { kind: 'enqueue-share-text', request, text: card, newChatAutoDelete: 86400, channelText: { ...channelText, text: '다른 글' } } as never))
  assert.throws(() => executeShareText(value, me, { kind: 'enqueue-share-text', request, text: card, newChatAutoDelete: 86400 } as never), 'the card is not the same content')
  // Words a chat message cannot carry as they stand, or a source that is not an id, are refused.
  for (const bad of [{ ...channelText, text: ' 공지' }, { ...channelText, text: '' }, { ...channelText, source: { channelId: 'ch/1', postId: 'p1' } }])
    assert.throws(() => executeShareText(db(), me, { kind: 'enqueue-share-text', request: { id: 'op2', targets: [{ chatId: 'c1', messageId: 'm1' }] }, text: card, channelText: bad } as never))
  // Media copies and the words do not go together: a post is one or the other.
  assert.throws(() => executeShareText(db(), me, { kind: 'enqueue-share-text', request: { id: 'op3', targets: [{ chatId: 'c1', messageId: 'm1' }] }, text: card, channelText,
    channelCopies: { source: channelText.source, copies: { c1: [] } } } as never))
})

const owner = (doc: FirestoreDocument, caption: string, asked: unknown[], queued: unknown[]) => ({
  closed: false, locked: false, isOpenChat: () => false, credentials: { signal: new AbortController().signal }, profile: { uid: me },
  contacts: { contactPeer: (uid: string) => ({ uid, displayName: uid }) },
  channels: { shareText: () => card, forwardPost: () => ({ doc, text: caption }) },
  forwardDestination: (chatId: string) => ({ chatId }),
  channelPostShareOn: async () => false, channelShare: () => ({ shared: async (...args: unknown[]) => { asked.push(args); return new Map() } }),
  delivery: {
    pendingDirect: (chatId: string) => chatId.startsWith('new_'),
    findDirect: async () => null, openDirect: async (peer: { uid: string }) => `new_${peer.uid}`,
    enqueueShareText: async (...args: unknown[]) => { queued.push(args) }
  }
})
const request = { id: 'op1', share: { requestId: 'r', channelId: 'ch1', channelVersion: '1:1', post: { id: 'p1', revision: 'a'.repeat(64) } },
  targets: [{ chatId: 'c1', messageId: 'm1' }], contacts: [{ uid: 'u3', messageId: 'm3' }] }
const forward = (AccountSession.prototype as unknown as { forwardChannelPostLink(this: unknown, request: unknown): Promise<void> }).forwardChannelPostLink

test('main: a post of words alone asks the server nothing and queues its words for every chat; a post with media is as before', async () => {
  const asked: unknown[] = [], queued: unknown[] = []
  await forward.call(owner(words, '  공지 **굵게**\n', asked, queued), request)
  assert.equal(asked.length, 0, 'nothing to share: no shareMorseForwardMedia')
  const [chats, , copies, text] = queued[0] as unknown[]
  assert.deepEqual(chats, { id: 'op1', targets: [{ chatId: 'c1', messageId: 'm1' }, { chatId: 'new_u3', messageId: 'm3' }] })
  assert.equal(copies, undefined)
  assert.deepEqual(text, channelText)
  const media: unknown[] = []
  await forward.call(owner(pictured, '공지', [], media), request)
  assert.equal((media[0] as unknown[])[3], undefined, 'a post with media: copies where shared, else the card')
})

// Plan ①-나 (정할 것 1): a private channel's posts still offer no «전달» — its summary has no publicSharing, the button asks
// for it and a public post, and main checks the channel is shareable again when it is pressed (shareLink, forwardPost).
test('a private channel\'s post still offers no forward', () => {
  const channel = (fields: Record<string, unknown>): FirestoreDocument => ({ name: `${documents}/channels/c1`, updateTime: { seconds: '1788220900', nanos: 0 },
    fields: { id: str('c1'), name: str('채널'), ownerId: str('owner'), createdAt: { timestampValue: { seconds: '1788220800', nanos: 0 } }, isPublic: { booleanValue: true }, type: str('public'), ...fields } } as unknown as FirestoreDocument)
  assert.doesNotThrow(() => shareableChannelMetadata(channel({})))
  assert.throws(() => shareableChannelMetadata(channel({ isPublic: { booleanValue: false }, type: str('private') })))
  const channels = readFileSync('src/main/accounts/channels.ts', 'utf8')
  assert.match(channels, /try \{ const metadata = shareableChannelMetadata\(doc\); publicSharing = /)
  // Backlog #37 ①-가: the forward reads the post as this account does, in a channel that may be shared.
  assert.match(channels, /forwardPost\(request[^\n]*\n\s+const channel = this\.postSource\(request\.channelId\)\.doc\n\s+shareableChannelMetadata\(channel\)/)
  assert.match(channels, /shareLink\(request: ChannelShareRequest\): string \{\n\s+const doc = this\.postSource\(request\.channelId\)\.doc\n\s+shareableChannelMetadata\(doc\)/)
  assert.match(readFileSync('src/renderer/src/channels/channel-section.tsx', 'utf8'), /sharing && \(post\.visibility === 'public' \|\| \(post\.visibility === 'subscribers' && forwardMedia && post\.forwardsAsCopy === true\)\) \? \{ label: tr\('전달'\)/)
})
