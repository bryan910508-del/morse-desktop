import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import * as forwardTable from '../../src/main/storage/forward-table'
import * as postForward from '../../src/shared/channel-share'
import { AccountSession } from '../../src/main/accounts/session'
import type { SendWire } from '../../src/shared/model'

// Review 11-24 19:2x (B585 (다), step 1): Desktop forwards a channel post into chats as iOS and Android do today — the share
// card «📢 [채널] 채널을 공유했어요\n{링크}» (iOS ChannelChatForwardView → MorseShareDispatch.sendChannelPlaintext,
// ChannelShareSheet.swift:532-544 @8dffa83c; Android forwardShare → channel_share_message, ChannelsTabScreen.kt:972-976
// @52a09b15) sent as each chat's own text, no forward header. Offered only where «링크 복사» is (a public post of a channel
// shared publicly — review ①), from the post's menu only (②). tdesktop's channel post menu has «Forward».
// Contacts with no chat (iOS selectedContactIds · B32) come in a later step; the server's copy ((다)) after that.
const share = { requestId: 'req1', channelId: 'ch1', channelVersion: '1700000000:5', post: { id: 'p1', revision: 'a'.repeat(64) } }
const take = <T>(module: Record<string, unknown>, name: string): T => {
  assert.equal(typeof module[name], 'function', name)
  return module[name] as T
}

test('the request: a post of a channel, one to a hundred chats (#2 상한 풂, was twenty), each once, no inquiry room', () => {
  const parse = take<(raw: unknown) => { id: string; share: typeof share; targets: { chatId: string; messageId: string }[]; contacts: unknown[] }>(postForward, 'channelPostForwardRequest')
  const ok = parse({ id: 'op1', share, targets: [{ chatId: 'c1', messageId: 'm1' }, { chatId: 'memo_me', messageId: 'm2' }] })
  // Step 1b: no contacts named is none (channel-post-forward-contacts.test.ts).
  assert.deepEqual(ok, { id: 'op1', share, targets: [{ chatId: 'c1', messageId: 'm1' }, { chatId: 'memo_me', messageId: 'm2' }], contacts: [] })
  const { post: _post, ...channelOnly } = share
  assert.throws(() => parse({ id: 'op1', share: channelOnly, targets: [{ chatId: 'c1', messageId: 'm1' }] }), 'a post, not the channel')
  assert.throws(() => parse({ id: 'op1', share, targets: [] }))
  assert.throws(() => parse({ id: 'op1', share, targets: Array.from({ length: 101 }, (_, i) => ({ chatId: `c${i}`, messageId: `m${i}` })) }))
  assert.throws(() => parse({ id: 'op1', share, targets: [{ chatId: 'c1', messageId: 'm1' }, { chatId: 'c1', messageId: 'm2' }] }), 'a chat once')
  assert.throws(() => parse({ id: 'op1', share, targets: [{ chatId: 'c1', messageId: 'm1' }, { chatId: 'c2', messageId: 'm1' }] }), 'an id once')
  assert.throws(() => parse({ id: 'op1', share, targets: [{ chatId: 'sub_inq_x', messageId: 'm1' }] }), 'not an inquiry room')
  assert.throws(() => parse({ id: 'op1', share, targets: [{ chatId: 'c1', messageId: 'm1' }], extra: 1 }))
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
const wires = (value: Database.Database): SendWire[] => (value.prepare('SELECT wire FROM intents ORDER BY sequence').all() as { wire: string }[]).map(row => JSON.parse(row.wire))
const card = '📢 [채널] 채널을 공유했어요\nhttps://talky-a38c3.web.app/channel/ch1/post/p1'

test('the queue: each chat gets the card as its own text — no forward header — once per operation', () => {
  const run = take<(db: Database.Database, uid: string, command: unknown) => unknown>(forwardTable, 'executeShareText')
  const value = db(), request = { id: 'op1', targets: [{ chatId: 'c1', messageId: 'm1' }, { chatId: 'c2', messageId: 'm2' }] }
  run(value, me, { kind: 'enqueue-share-text', request, text: card })
  const rows = wires(value)
  assert.deepEqual(rows.map(wire => [wire.id, wire.chatId, wire.type, wire.text, wire.senderId, wire.isSilent, wire.isEncrypted]),
    [['m1', 'c1', 'text', card, me, false, false], ['m2', 'c2', 'text', card, me, false, false]])
  assert.ok(rows.every(wire => !('isForwarded' in wire) && !('forwardSource' in wire)), 'a share card, not a forwarded copy')
  run(value, me, { kind: 'enqueue-share-text', request, text: card })
  assert.equal(wires(value).length, 2, 'the same operation again writes nothing')
  assert.throws(() => run(value, me, { kind: 'enqueue-share-text', request, text: `${card}!` }), 'the same operation with other words')
  assert.throws(() => run(value, me, { kind: 'enqueue-share-text', request: { id: 'op2', targets: [{ chatId: 'c3', messageId: 'm1' }] }, text: card }), 'an id already queued')
})

test('main: the card is read from the channel as it is now, and every chat must still take a forward', async () => {
  const forward = (AccountSession.prototype as unknown as Record<string, unknown>).forwardChannelPostLink
  assert.equal(typeof forward, 'function', 'forwardChannelPostLink')
  let prepared: (() => string) | null = null, queued: unknown = null
  const owner = (destinations: string[]) => ({
    closed: false, locked: false,
    channels: { shareText: (request: typeof share) => { assert.deepEqual(request, share); return card }, forwardPost: () => ({ doc: { fields: {} }, text: '' }) },
    forwardDestination: (chatId: string) => destinations.includes(chatId) ? { chatId } : null,
    // Step 2 (channel-post-forward-copies.test.ts): the server shared nothing here — the card.
    credentials: {}, channelPostShareOn: async () => false, channelShare: () => ({ shared: async () => new Map() }),
    delivery: { pendingDirect: () => false, enqueueShareText: async (request: unknown, prepare: () => string) => { queued = request; prepared = prepare } }
  })
  const request = { id: 'op1', share, targets: [{ chatId: 'c1', messageId: 'm1' }], contacts: [] }
  await (forward as (r: unknown) => Promise<void>).call(owner(['c1']), request)
  assert.deepEqual(queued, { id: 'op1', targets: [{ chatId: 'c1', messageId: 'm1' }] })
  assert.equal(prepared!(), card)
  await (forward as (r: unknown) => Promise<void>).call(owner([]), request)
  assert.throws(() => prepared!(), 'a chat that no longer takes a forward')
  await assert.rejects(Promise.resolve().then(() => (forward as (r: unknown) => Promise<void>).call({ ...owner(['c1']), locked: true }, request)))
})

test('the wiring: targets and send over IPC, checked in main', () => {
  const index = readFileSync('src/main/index.ts', 'utf8'), preload = readFileSync('src/preload/index.ts', 'utf8'), model = readFileSync('src/shared/model.ts', 'utf8')
  assert.match(index, /handle\('channel-forward-targets', \(uid, raw\) => accounts\.requireActive\(identifier\(uid\)\)\.channelForwardTargets\(channelShareRequest\(raw\)\)\)/)
  assert.match(index, /handle\('forward-channel-post-link', \(uid, raw\) => \{\n\s+if \(screenLocked\) throw new Error\(tr\('화면 잠금을 해제한 뒤 전달해 주세요\.'\)\)\n\s+return accounts\.requireActive\(identifier\(uid\)\)\.forwardChannelPostLink\(channelPostForwardRequest\(raw\)\)/)
  assert.match(preload, /channelForwardTargets: \(uid, share\) => ipcRenderer\.invoke\('morse:channel-forward-targets', uid, share\)/)
  assert.match(preload, /forwardChannelPostLink: \(uid, request\) => ipcRenderer\.invoke\('morse:forward-channel-post-link', uid, request\)/)
  assert.match(model, /channelForwardTargets\(accountUid: string, share: import\('\.\/channel-share'\)\.ChannelShareRequest\): Promise<ForwardTarget\[\]>/)
  assert.match(model, /forwardChannelPostLink\(accountUid: string, request: import\('\.\/channel-share'\)\.ChannelPostForwardRequest\): Promise<import\('\.\/channel-share'\)\.ChannelPostForwarded>/)
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /channelForwardTargets\(share: ChannelShareRequest\): ForwardTarget\[\] \{\n\s+if \(this\.sharesPosts && share\.post\) this\.postToShare\(share\.channelId, share\.post\.id\); else this\.channels\.forwardPost\(share\)\n\s+return this\.savedFirst\(/)
})

test('the post menu: «전달» where «링크 복사» is, opening the box that sends the card', () => {
  const section = readFileSync('src/renderer/src/channels/channel-section.tsx', 'utf8')
  // Backlog #37 ①-가: a subscribers-only post too while channel_forward_media is on (channel-subscribers-forward.test.ts).
  assert.match(section, /sharing && \(post\.visibility === 'public' \|\| \(post\.visibility === 'subscribers' && forwardMedia && post\.forwardsAsCopy === true\)\) \? \{ label: tr\('전달'\), icon: <Forward size=\{18\} \/>, onSelect: \(\) => showChannelPostForwardBox\(accountUid, \{ requestId, channelId, channelVersion: sharing\.version, post: \{ id: post\.id, revision: post\.revision \} \}\) \} : null/)
  const box = readFileSync('src/renderer/src/boxes/channel-forward-box.tsx', 'utf8')
  assert.match(box, /window\.morse\.channelForwardTargets\(accountUid, share\)/)
  assert.match(box, /window\.morse\.forwardChannelPostLink\(accountUid, \{ id: operationId, share, targets: selected\.map\(chatId => \(\{ chatId, messageId: crypto\.randomUUID\(\) \}\)\),/)
  // A 1:1 with a person this account blocked is refused before anything is written, as the message forward does.
  assert.match(box, /blockedChoice\(/)
  assert.match(box, /maxChannelForwardTargets/)
})
