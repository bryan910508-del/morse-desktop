import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import { featureOn, featureSwitches } from '../../src/main/api/feature-switch'
import { executeShareText } from '../../src/main/storage/forward-table'
import { AccountSession } from '../../src/main/accounts/session'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'

// Backlog #37 ①-가 (reports/android/2026-11-27-plan-channel-forward-followups.md §3 ①-가, contracts/B585-channel-forward.md
// §4 덧 — review 11-27 11:2x): a public channel's subscribers-only post is forwarded to chats as Telegram forwards any post
// of a channel without noforwards — the reader may forward what it reads. Its link opens for subscribers only, so the card
// is never its fallback: «전달» shows only while channel_forward_media is on (app_config/channel_forward_media.enabled or the
// account's featureAccess.channelForwardMedia), a chat the server did not share it with is not sent to and is told «지금
// 전달할 수 없어요», and a post of words alone goes as its words (backlog #37 ③) to every chat. A public post is as before.
const str = (value: string) => ({ stringValue: value })
const list = (values: unknown[]) => ({ arrayValue: { values } })
const config = (enabled: boolean): FirestoreDocument => ({ name: `${documents}/app_config/channel_forward_media`, fields: { enabled: { booleanValue: enabled } } } as unknown as FirestoreDocument)
const access = (on: boolean): FirestoreDocument => ({ name: `${documents}/users/me/featureAccess/state`, fields: { channelForwardMedia: { booleanValue: on } } } as unknown as FirestoreDocument)

test('the switch: channel_forward_media, on for everyone or for this account', () => {
  assert.equal((featureSwitches as Record<string, string>).channel_forward_media, 'channelForwardMedia')
  const on = (a: FirestoreDocument | null, b: FirestoreDocument | null): boolean => featureOn('channel_forward_media' as never, a, b)
  assert.equal(on(config(true), null), true)
  assert.equal(on(config(false), access(true)), true)
  assert.equal(on(config(false), access(false)), false)
  assert.equal(on(null, null), false, 'an old server with no document: off')
  const share = readFileSync('src/main/accounts/forward-media-share.ts', 'utf8')
  assert.match(share, /export function channelForwardMediaSwitch\(auth: ReadCredentials, uid: string\): \(\) => Promise<boolean>/)
  assert.match(share, /app_config\/channel_forward_media/)
})

const me = 'RAk6me'
const card = '📢 [채널] 채널을 공유했어요\nhttps://talky-a38c3.web.app/channel/ch1/post/p1'
const pictured = { name: `${documents}/channels/ch1/posts/p1`, fields: { channelId: str('ch1'), visibility: str('subscribers'),
  mediaKeys: list([str('gs://talky-a38c3.firebasestorage.app/channel_posts/ch1/a.jpg')]), mediaTypes: list([str('image')]), mediaWidthsPx: list([{ integerValue: '800' }]), mediaHeightsPx: list([{ integerValue: '600' }]) } } as unknown as FirestoreDocument
const words = { name: `${documents}/channels/ch1/posts/p1`, fields: { channelId: str('ch1'), visibility: str('subscribers') } } as unknown as FirestoreDocument
const answered = { sourceURLs: ['gs://talky-a38c3.firebasestorage.app/channel_posts/ch1/a.jpg'], resourceURLs: ['gs://talky-a38c3.firebasestorage.app/chat_media/chpost_ch1/g1_a.jpg'], resourceSizes: [10] }
const owner = (doc: FirestoreDocument, visibility: 'public' | 'subscribers', switchOn: boolean, sharedWith: string[], log: { asked: unknown[]; queued: unknown[]; made: string[] }) => ({
  closed: false, locked: false, isOpenChat: () => false, credentials: { signal: new AbortController().signal }, profile: { uid: me },
  contacts: { contactPeer: (uid: string) => ({ uid, displayName: uid }) },
  channels: { shareText: () => card, forwardText: () => card, forwardPost: () => ({ doc, text: doc === words ? '구독자 공지' : '', visibility }) },
  channelForwardMediaOn: async () => switchOn,
  forwardDestination: (chatId: string) => ({ chatId }),
  channelPostShareOn: async () => false, channelShare: () => ({ shared: async (...args: unknown[]) => { log.asked.push(args); return new Map(sharedWith.map(chatId => [chatId, answered])) } }),
  delivery: {
    pendingDirect: (chatId: string) => chatId.startsWith('new_'),
    findDirect: async () => null, openDirect: async (peer: { uid: string }) => { log.made.push(peer.uid); return `new_${peer.uid}` },
    enqueueShareText: async (...args: unknown[]) => { log.queued.push(args) }
  }
})
const request = { id: 'op1', share: { requestId: 'r', channelId: 'ch1', channelVersion: '1:1', post: { id: 'p1', revision: 'a'.repeat(64) } },
  targets: [{ chatId: 'c1', messageId: 'm1' }, { chatId: 'c2', messageId: 'm2' }], contacts: [{ uid: 'u3', messageId: 'm3' }] }
const forward = (AccountSession.prototype as unknown as { forwardChannelPostLink(this: unknown, request: unknown): Promise<{ sent: number; unsent: { chats: string[]; contacts: string[] } }> }).forwardChannelPostLink
const fresh = () => ({ asked: [] as unknown[], queued: [] as unknown[], made: [] as string[] })

test('a subscribers-only post with media: the chats the server shared it with get the copies; the rest are not sent to', async () => {
  const log = fresh()
  const result = await forward.call(owner(pictured, 'subscribers', true, ['c1'], log), request)
  assert.deepEqual(result, { sent: 1, unsent: { chats: ['c2'], contacts: ['u3'] } })
  assert.deepEqual(log.asked.map(args => (args as unknown[])[2]), [['c1', 'c2']], 'the chats with a room are asked')
  assert.deepEqual(log.made, [], 'a 1:1 not made yet has no room to share into: it is not made for nothing')
  const [chats, , copies, text, copiesOnly] = log.queued[0] as unknown[]
  assert.deepEqual(chats, { id: 'op1', targets: [{ chatId: 'c1', messageId: 'm1' }] })
  assert.deepEqual(Object.keys((copies as { copies: object }).copies), ['c1'])
  assert.equal(text, undefined)
  assert.equal(copiesOnly, true, 'the queue refuses a card for it')
})

test('a subscribers-only post no chat could take, or with the switch off, is not sent at all', async () => {
  for (const [switchOn, sharedWith] of [[true, []], [false, ['c1', 'c2']]] as const) {
    const log = fresh()
    await assert.rejects(forward.call(owner(pictured, 'subscribers', switchOn, [...sharedWith], log), request), (error: Error) => error.message === '지금 전달할 수 없어요')
    assert.equal(log.queued.length, 0); assert.deepEqual(log.made, [])
    if (!switchOn) assert.equal(log.asked.length, 0, 'switch off: the server is not asked')
  }
})

test('a subscribers-only post of words alone goes to every chat as its words, a 1:1 not made yet too', async () => {
  const log = fresh()
  const result = await forward.call(owner(words, 'subscribers', true, [], log), request)
  assert.deepEqual(result, { sent: 3, unsent: { chats: [], contacts: [] } })
  assert.equal(log.asked.length, 0)
  assert.deepEqual(log.made, ['u3'])
  const [chats, , copies, text] = log.queued[0] as unknown[]
  assert.equal((chats as { targets: unknown[] }).targets.length, 3)
  assert.equal(copies, undefined)
  assert.deepEqual(text, { source: { channelId: 'ch1', postId: 'p1' }, text: '구독자 공지' })
})

test('a public post is as before: copies where shared, the card elsewhere, every chat sent to', async () => {
  const log = fresh()
  const result = await forward.call(owner(pictured, 'public', false, ['c1'], log), request)
  assert.deepEqual(result, { sent: 3, unsent: { chats: [], contacts: [] } })
  const [chats, , , , copiesOnly] = log.queued[0] as unknown[]
  assert.equal((chats as { targets: unknown[] }).targets.length, 3)
  assert.equal(copiesOnly, undefined)
})

test('the queue: with copies only, a chat with neither copies nor words is refused, never given the card', () => {
  const db = new Database(':memory:')
  db.exec(`CREATE TABLE forward_receipts (operation_id TEXT PRIMARY KEY, request_digest TEXT NOT NULL, content_digest TEXT NOT NULL);
    CREATE TABLE forward_jobs (operation_id TEXT PRIMARY KEY, content TEXT NOT NULL, targets TEXT NOT NULL, next INTEGER NOT NULL DEFAULT 0, created_at REAL NOT NULL);
    CREATE TABLE intents (sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, chat_id TEXT NOT NULL, wire TEXT, digest TEXT NOT NULL, created_at REAL NOT NULL,
      state TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', upload TEXT, source BLOB, source_digest TEXT, upload_request_digest TEXT, forward_operation_id TEXT);`)
  const copy = { kind: 'image', urls: [answered.resourceURLs[0]], caption: '', metadata: { mediaWidthPx: 800, mediaHeightPx: 600 } }
  assert.throws(() => executeShareText(db, me, { kind: 'enqueue-share-text', request: { id: 'op1', targets: [{ chatId: 'c1', messageId: 'm1' }, { chatId: 'c2', messageId: 'm2' }] }, text: card,
    channelCopies: { source: { channelId: 'ch1', postId: 'p1' }, copies: { c1: [copy] } }, copiesOnly: true } as never))
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM intents').get() as { n: number }).n, 0)
  executeShareText(db, me, { kind: 'enqueue-share-text', request: { id: 'op1', targets: [{ chatId: 'c1', messageId: 'm1' }] }, text: card,
    channelCopies: { source: { channelId: 'ch1', postId: 'p1' }, copies: { c1: [copy] } }, copiesOnly: true } as never)
  assert.deepEqual((db.prepare('SELECT chat_id FROM intents').all() as { chat_id: string }[]).map(row => row.chat_id), ['c1'])
})

test('main reads the post as this account reads it, for a forward: a subscribers-only post too; its link stays public only', () => {
  const channels = readFileSync('src/main/accounts/channels.ts', 'utf8'), posts = readFileSync('src/main/accounts/channel-posts.ts', 'utf8')
  // The link (copy, card) still asks for a public post (shareSource 'public').
  assert.match(posts, /shareSource\(request: ChannelShareRequest\): void \{[\s\S]*?decodeChannelPost\(post, request\.channelId, 'public', this\.uid\)/)
  // The forward asks for one this account reads, in a channel that may be shared.
  assert.match(posts, /forwardSource\(request: ChannelShareRequest\): \{ doc: FirestoreDocument; post: ChannelPostText \} \{[\s\S]*?decodeChannelPost\(doc, request\.channelId, 'member', this\.uid\)/)
  assert.match(channels, /forwardPost\(request[^\n]*\{\n\s+const channel = this\.postSource\(request\.channelId\)\.doc\n\s+shareableChannelMetadata\(channel\)/)
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /channelForwardTargets\(share: ChannelShareRequest\): ForwardTarget\[\] \{\n\s+if \(this\.sharesPosts && share\.post\) this\.postToShare\(share\.channelId, share\.post\.id\); else this\.channels\.forwardPost\(share\)/)
  assert.match(session, /async channelForwardMediaOn\(\): Promise<boolean> \{[\s\S]*?Promise\.all\(\[this\.shareSwitch\(\)\.catch\(\(\) => false\), this\.channelForwardMediaRead\(\)\.catch\(\(\) => false\)\]\)\n\s+return share && channel/)
  const index = readFileSync('src/main/index.ts', 'utf8'), preload = readFileSync('src/preload/index.ts', 'utf8'), model = readFileSync('src/shared/model.ts', 'utf8')
  assert.match(index, /handle\('channel-forward-media-on', uid => accounts\.requireActive\(identifier\(uid\)\)\.channelForwardMediaOn\(\)\)/)
  assert.match(preload, /channelForwardMediaOn: uid => ipcRenderer\.invoke\('morse:channel-forward-media-on', uid\)/)
  assert.match(model, /channelForwardMediaOn\(accountUid: string\): Promise<boolean>/)
  assert.match(model, /forwardChannelPostLink\(accountUid: string, request: import\('\.\/channel-share'\)\.ChannelPostForwardRequest\): Promise<import\('\.\/channel-share'\)\.ChannelPostForwarded>/)
})

test('the post menu: «전달» on a subscribers-only post only while the switch is on; «링크 복사» on public posts only', () => {
  const section = readFileSync('src/renderer/src/channels/channel-section.tsx', 'utf8')
  assert.match(section, /sharing && \(post\.visibility === 'public' \|\| \(post\.visibility === 'subscribers' && forwardMedia && post\.forwardsAsCopy === true\)\) \? \{ label: tr\('전달'\)/)
  assert.match(section, /sharing && post\.visibility === 'public' \? \{ label: tr\('링크 복사'\)/)
  assert.match(section, /window\.morse\.channelForwardMediaOn\(accountUid\)/)
  const box = readFileSync('src/renderer/src/boxes/channel-forward-box.tsx', 'utf8')
  assert.match(box, /const result = await trackWrite\(window\.morse\.forwardChannelPostLink\(/)
  assert.match(box, /setSelected\(result\.unsent\.chats\); setSelectedContacts\(result\.unsent\.contacts\)\n\s*setError\(tr\('전달했습니다\. \{0\}개 대화에는 지금 전달할 수 없어요\.', \[left\]\)\); return\n/)
  for (const file of ['src/shared/i18n/en.json', 'src/shared/i18n/ru.json']) {
    const words = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
    // Review 11-27 10:4x ①: the three apps' words — nothing sent, as Android cd57668d and iOS say it; some not sent (Desktop
    // alone closes the box), its end in the same words.
    assert.equal(words['지금 전달할 수 없어요'], file.endsWith('en.json') ? "Can't forward this right now" : 'Сейчас это нельзя переслать', file)
    assert.equal(words['전달했습니다. {0}개 대화에는 지금 전달할 수 없어요.'], file.endsWith('en.json') ? "Forwarded. Can't forward this to {0} of the chats right now." : 'Переслано. В {0} из чатов сейчас это нельзя переслать.', file)
    assert.equal(words['이 게시물은 지금 전달할 수 없어요.'], undefined, 'the old words go')
  }
})
