import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import { executeShareText } from '../../src/main/storage/forward-table'
import { channelPostForwardRequest } from '../../src/shared/channel-share'
import { AccountSession } from '../../src/main/accounts/session'
import type { TextSendWire } from '../../src/shared/model'

// Review 11-24 19:2x (B585 (다), step 1b — «연락처는 링크»): a channel post's forward box offers the contacts with no 1:1 among
// its chats too, as iOS ChannelChatForwardView does (selectedContactIds — «Contacts without a listed chat; a send makes or
// reuses their 1:1 (B32)», ChannelShareSheet.swift @8dffa83c; MorseShareDispatch.sendChannelPlaintext: a contact whose 1:1
// was chosen too already has the card). Each contact's 1:1 is the pair's room, listed or not, else a new one the card
// makes — as a profile's «메시지 보내기» finds it (startContactChat: findDirect ?? openDirect). Ten in all.
const share = { requestId: 'req1', channelId: 'ch1', channelVersion: '1700000000:5', post: { id: 'p1', revision: 'a'.repeat(64) } }
const card = '📢 [채널] 채널을 공유했어요\nhttps://talky-a38c3.web.app/channel/ch1/post/p1'

test('the request names contacts by uid; chats and contacts are a hundred in all (#2 상한 풂, was twenty), each id once', () => {
  const ok = channelPostForwardRequest({ id: 'op1', share, targets: [], contacts: [{ uid: 'u1', messageId: 'm1' }] })
  assert.deepEqual(ok.contacts, [{ uid: 'u1', messageId: 'm1' }])
  assert.deepEqual(ok.targets, [])
  assert.throws(() => channelPostForwardRequest({ id: 'op1', share, targets: [], contacts: [] }), 'someone')
  assert.throws(() => channelPostForwardRequest({ id: 'op1', share, targets: Array.from({ length: 51 }, (_, i) => ({ chatId: `c${i}`, messageId: `m${i}` })),
    contacts: Array.from({ length: 50 }, (_, i) => ({ uid: `u${i}`, messageId: `n${i}` })) }), 'a hundred and one')
  assert.throws(() => channelPostForwardRequest({ id: 'op1', share, targets: [{ chatId: 'c1', messageId: 'm1' }], contacts: [{ uid: 'u1', messageId: 'm1' }] }), 'an id once')
  assert.throws(() => channelPostForwardRequest({ id: 'op1', share, targets: [], contacts: [{ uid: 'u1', messageId: 'm1' }, { uid: 'u1', messageId: 'm2' }] }), 'a contact once')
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
const wires = (value: Database.Database): TextSendWire[] => (value.prepare('SELECT wire FROM intents ORDER BY sequence').all() as { wire: string }[]).map(row => JSON.parse(row.wire))

test('the queue: a contact\'s 1:1 not made yet takes the card as its first message, which makes it', () => {
  const value = db()
  executeShareText(value, me, { kind: 'enqueue-share-text', request: { id: 'op1', targets: [{ chatId: 'c1', messageId: 'm1' }, { chatId: 'new1', messageId: 'm2', peerUid: 'u1' }] },
    text: card, newChatAutoDelete: 86400 })
  const [listed, made] = wires(value)
  assert.equal(listed!.peerUid, undefined)
  assert.equal(listed!.autoDeleteSeconds, undefined, 'a listed chat keeps its own timer')
  assert.deepEqual([made!.peerUid, made!.chatType, made!.autoDeleteSeconds, made!.autoDeleteMyOnly], ['u1', 'direct', 86400, false], 'as a new chat\'s first message (outbox enqueue)')
  const quiet = db()
  executeShareText(quiet, me, { kind: 'enqueue-share-text', request: { id: 'op1', targets: [{ chatId: 'new1', messageId: 'm2', peerUid: 'u1' }] }, text: card, newChatAutoDelete: 0 })
  assert.equal(wires(quiet)[0]!.autoDeleteSeconds, undefined)
  assert.throws(() => executeShareText(db(), me, { kind: 'enqueue-share-text', request: { id: 'op1', targets: [{ chatId: 'new1', messageId: 'm2', peerUid: me }] }, text: card }), 'not this account')
})

test('main: each contact\'s 1:1 is found or made; one whose 1:1 was chosen too is not sent twice; only chosen chats must take a forward', async () => {
  const made: string[] = [], queued: { id: string; targets: { chatId: string; messageId: string }[] }[] = []
  let prepare: (() => string) | null = null
  const owner = {
    closed: false, locked: false,
    isOpenChat: () => false,
    contacts: { contactPeer: (uid: string) => { if (uid === 'stranger') throw new Error('not a contact'); return { uid, displayName: uid.toUpperCase() } } },
    channels: { shareText: () => card, forwardPost: () => ({ doc: { fields: {} }, text: '' }) },
    forwardDestination: (chatId: string) => chatId.startsWith('c') ? { chatId } : null,
    // Step 2 (channel-post-forward-copies.test.ts): the server shared nothing here — the card.
    credentials: {}, channelPostShareOn: async () => false, channelShare: () => ({ shared: async () => new Map() }),
    delivery: {
      pendingDirect: (chatId: string) => chatId.startsWith('new_'),
      findDirect: async (uid: string) => ({ u1: 'c1', u2: 'd2' } as Record<string, string>)[uid] ?? null,
      openDirect: async (peer: { uid: string; displayName: string }, lookedUp: boolean) => { assert.equal(lookedUp, true); made.push(`${peer.uid}:${peer.displayName}`); return `new_${peer.uid}` },
      enqueueShareText: async (request: { id: string; targets: { chatId: string; messageId: string }[] }, check: () => string) => { queued.push(request); prepare = check }
    }
  }
  const forward = (AccountSession.prototype as unknown as { forwardChannelPostLink(this: unknown, request: unknown): Promise<void> }).forwardChannelPostLink
  await forward.call(owner, { id: 'op1', share, targets: [{ chatId: 'c1', messageId: 'm1' }],
    contacts: [{ uid: 'u1', messageId: 'n1' }, { uid: 'u2', messageId: 'n2' }, { uid: 'u3', messageId: 'n3' }] })
  assert.deepEqual(queued[0], { id: 'op1', targets: [{ chatId: 'c1', messageId: 'm1' }, { chatId: 'd2', messageId: 'n2' }, { chatId: 'new_u3', messageId: 'n3' }] },
    'u1\'s 1:1 is c1, chosen already; u2\'s is d2, not listed; u3 has none — made')
  assert.deepEqual(made, ['u3:U3'])
  assert.equal(prepare!(), card, 'd2 and new_u3 are checked by the queue (listed or pending, and writable), not as a forward\'s list')
  await assert.rejects(forward.call(owner, { id: 'op2', share, targets: [], contacts: [{ uid: 'stranger', messageId: 'n9' }] }), /not a contact/)
})

test('the queue step takes a pending 1:1 and names its peer; contacts are read by uid', () => {
  const outbox = readFileSync('src/main/messaging/outbox.ts', 'utf8')
  const step = outbox.slice(outbox.indexOf('  async enqueueShareText('), outbox.indexOf('  async enqueueForwardTexts('))
  assert.match(step, /const pending = this\.pending\.get\(target\.chatId\)\n\s+return pending \? \{ \.\.\.target, peerUid: pending\.peerUid \} : \{ \.\.\.target \}/)
  assert.match(step, /!\(this\.context\(\)\.dialogs\.has\(target\.chatId\) \|\| this\.pending\.has\(target\.chatId\)\) \|\| !this\.eligible\(target\.chatId\)/)
  assert.match(step, /newChatAutoDelete: this\.newChatAutoDelete\(\)\.seconds/)
  const contacts = readFileSync('src/main/accounts/contacts.ts', 'utf8')
  assert.match(contacts, /contactPeer\(uid: string\): \{ uid: string; displayName: string \} \{\n\s+const item = this\.items\.get\(uid\)\n\s+if \(!this\.has\(uid\) \|\| !item \|\| uid === this\.uid\) throw/)
})

test('the box: contacts with no 1:1 among the chats, not blocked, twenty in all with the chats', () => {
  const box = readFileSync('src/renderer/src/boxes/channel-forward-box.tsx', 'utf8')
  assert.match(box, /contact\.uid !== accountUid && !listedPeers\.has\(contact\.uid\) && !blockedUids\?\.includes\(contact\.uid\)/)
  assert.match(box, /const chosen = selected\.length \+ selectedContacts\.length/)
  assert.match(box, /contacts: selectedContacts\.map\(uid => \(\{ uid, messageId: crypto\.randomUUID\(\) \}\)\)/)
  assert.match(box, /selectedContacts\.some\(uid => blockedUidsNow\(accountUid\)\?\.includes\(uid\)\)/)
})
