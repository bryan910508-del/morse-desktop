import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { mock, test } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import { ChannelInquiries } from '../../src/main/accounts/channel-inquiries'
import { ChannelStories, decodeChannelStory, type ChannelStoryFeed } from '../../src/main/accounts/channel-stories'
import { ContactsSession } from '../../src/main/accounts/contacts'
import { HistoryReader } from '../../src/main/accounts/history-reader'
import { publicProfilePath } from '../../src/main/accounts/peer-profiles'
import { storageBucket } from '../../src/main/media/media-document'
import { storyReplyWire } from '../../src/main/messaging/story-reply-wire'
import { downloadChannelStoryFile } from '../../src/main/network/channel-story-media'
import { FirestoreReader, type ReadCredentials, type WatchEvents } from '../../src/main/network/firestore-rpc'
import { documents, type FirestoreDocument, type ReadDialog } from '../../src/main/network/firestore-values'
import { ServerClock, serverClock } from '../../src/main/network/server-clock'
import { feedStoryFromDocument, type FeedStory } from '../../src/main/network/story-feed-document'
import { callableStories } from '../../src/main/network/story-views'
import { executeStoryReplySend } from '../../src/main/storage/story-reply-send-table'
import type { HistorySnapshot } from '../../src/shared/model'
import type { PendingStoryReplyDraft } from '../../src/shared/story-reply-draft'

// 0.241.62, the review's two sweeps of 12-23 (reports/review/2026-12-23-privacy-sweep.md desktop0·1,
// 2026-12-23-loss-sweep.md desktop1).
const text = (value: string) => ({ stringValue: value })
const at = (ms: number) => ({ timestampValue: { seconds: String(Math.floor(ms / 1000)), nanos: Math.floor(ms % 1000) * 1e6 } })
const doc = (name: string, fields: Record<string, unknown>): FirestoreDocument =>
  ({ name, updateTime: { seconds: '1', nanos: 0 }, createTime: { seconds: '1', nanos: 0 }, fields } as unknown as FirestoreDocument)
const rows = (...docs: FirestoreDocument[]): Map<string, FirestoreDocument> => new Map(docs.map(item => [item.name, item]))
const settle = async () => { for (let turn = 0; turn < 12; turn++) await new Promise(resolve => setImmediate(resolve)) }
const source = (path: string): string => readFileSync(join(process.cwd(), path), 'utf8')
const auth = () => ({ signal: new AbortController().signal, authorize: async () => ({ idToken: 'id', appCheckToken: 'check', expiresAt: Date.now() + 60000 }) }) as unknown as ReadCredentials
const hour = 3_600_000, realNow = Date.now

// ---- #581: a computer clock that runs ahead. First, before this run has heard the server's time.
const chatId = 'chat1', me = 'me', peer = 'peer'
const dialog = {
  summary: { id: chatId, version: '1:0', kind: 'direct', title: 'peer', participantUids: [me, peer], preview: '', unreadCount: 0, markedUnread: false,
    readPositions: {}, readSync: { status: 'ready' }, pinned: false, pinVersion: '', muted: false, archived: false, top: null, pinnedForAll: [] },
  cutoff: null, participantNames: { [me]: 'me', [peer]: 'peer' }, accountUid: me
} as unknown as ReadDialog
const chatMessage = (id: string, deleteAt: number): FirestoreDocument => doc(`${documents}/chats/${chatId}/messages/${id}`,
  { createdAt: at(deleteAt - hour), senderId: text(peer), text: text(id), type: text('text'), status: text('sent'), deleteAt: at(deleteAt) })
async function openRoom(docs: FirestoreDocument[]): Promise<{ deleted: string[]; shown: string[] }> {
  const deleted: string[] = []
  let last: HistorySnapshot | null = null, revision = 0
  const reader = { watch: (_t: unknown, _s: AbortSignal, events: WatchEvents) => { queueMicrotask(() => { events.snapshot(rows(...docs)); events.state('ready') }); return () => {} },
    query: async () => docs, deleteMessage: async (_doc: unknown, _chat: string, id: string) => { deleted.push(id) } } as unknown as FirestoreReader
  const history = new HistoryReader(dialog, reader, snapshot => { last = snapshot }, () => ++revision)
  history.start(); await settle()
  const shown = last!.messages.map(message => message.id)
  history.close()
  return { deleted, shown }
}
const withClock = async <T>(ahead: number, run: () => Promise<T>): Promise<T> => {
  Date.now = () => realNow() + ahead
  try { return await run() } finally { Date.now = realNow }
}

test('#581 with no word of the server\'s time in this run, nothing is deleted from the server by the clock', async () => {
  const room = await withClock(2 * hour, () => openRoom([chatMessage('m1', realNow() + hour)]))
  assert.deepEqual(room.deleted, [], 'the message has an hour left; the computer\'s clock is two hours ahead')
})

test('#581 a clock two hours ahead deletes nothing and hides nothing that has time left; what has really ended goes', async () => {
  await withClock(2 * hour, async () => {
    serverClock.issued(Math.floor(realNow() / 1000), Date.now())
    const room = await openRoom([chatMessage('ended', realNow() - 60_000), chatMessage('m1', realNow() + hour)])
    assert.deepEqual(room, { deleted: ['ended'], shown: ['m1'] })
  })
})

test('#581 a clock set forward while the app runs is no word of the server\'s time until the server says it again', () => {
  let local = 1_000_000, steady = 0
  const clock = new ServerClock(() => local, () => steady)
  assert.equal(clock.sure, false, 'nothing heard yet')
  clock.issued(1000, local)
  assert.equal(clock.sure, true)
  local += 600_000; steady += 600_000
  assert.equal(clock.sure, true, 'ten minutes on')
  local += 2 * hour
  assert.equal(clock.sure, false, 'the clock was set two hours forward')
  clock.answered(local, local, 1_600_000)
  assert.equal(clock.sure, true)
})

const inquiryId = 'ch-a_me', inquiryRoom = `${documents}/channelInquiries/${inquiryId}`
test('#581 an inquiry room keeps the same time', async () => {
  await withClock(2 * hour, async () => {
    serverClock.issued(Math.floor(realNow() / 1000), Date.now())
    const base = realNow(), deleted: string[] = [], watches: { target: { query?: { parent?: string } }; events: WatchEvents }[] = []
    const room = doc(inquiryRoom, { channelOwnerId: text('owner1'), subscriberId: text(me), channelId: text('ch-a'), channelName: text('채널'), unreadForSubscriber: { integerValue: '0' } })
    const message = (id: string, deleteAt: number) => doc(`${inquiryRoom}/messages/${id}`, { senderId: text('owner1'), senderType: text('owner'), type: text('text'), text: text(id), createdAt: at(deleteAt - hour), deleteAt: at(deleteAt) })
    const reader = { getDocument: async () => room, query: async () => [], close: () => {}, deleteInquiryMessage: async (_room: string, id: string) => { deleted.push(id) },
      watch: (target: { query?: { parent?: string } }, _signal: AbortSignal, events: WatchEvents) => { watches.push({ target, events }); return () => {} } }
    const inquiries = new ChannelInquiries(me, auth(), () => {}, () => ({ authorName: '나', authorPhotoURL: null }), () => true, () => {},
      async () => {}, async () => {}, () => false, async () => 'unconfirmed', () => false, () => room)
    ;(inquiries as unknown as { reader: unknown }).reader = reader
    inquiries.openThread({ requestId: '3f2504e0-4f89-41d3-9a0c-0305e82c3301', inquiryId }); await settle()
    watches.find(watch => watch.target.query?.parent === inquiryRoom)!.events.snapshot(rows(message('ended', base - 60_000), message('m1', base + hour)), { seconds: String(Math.floor(base / 1000)), nanos: 0 } as never)
    await settle()
    assert.deepEqual(inquiries.snapshot!.thread!.items.map(item => item.id), ['m1'], 'an hour left: shown')
    assert.deepEqual(deleted, ['ended'])
    inquiries.close()
  })
})

// ---- #562: the name a story reply carries to the story's owner.
test('#562 the name that goes to the server is the person\'s public one, never the name this account saved', async () => {
  const targets: { paths: string[]; events: WatchEvents }[] = []
  const reader = { watch(target: { documents?: { documents: string[] }; query?: { parent: string } }, _signal: AbortSignal, events: WatchEvents) {
    targets.push({ paths: target.documents?.documents ?? [`query:${target.query?.parent}`], events }); return () => {} }, close() {} } as unknown as FirestoreReader
  const store = async <T,>(command: { kind: string }): Promise<T> => (command.kind === 'contact-labels' ? [{ uid: 'u1', nickname: '내가 지은 이름' }] : []) as T
  const contacts = new ContactsSession(me, auth(), () => {}, store as never, () => {}, () => reader)
  contacts.connection(true); await settle()
  targets.find(target => target.paths[0] === `query:${documents}/users/${me}`)!.events.snapshot(rows(doc(`${documents}/users/${me}/contacts/u1`, { displayName: text('연락처 사본') })))
  // The contact document's copy may be a name this account chose on a phone, so it is no public name either.
  assert.equal(contacts.publicName('u1'), '')
  targets.find(target => target.paths.includes(publicProfilePath('u1')))!.events.snapshot(rows(doc(publicProfilePath('u1'), { displayName: text('민지') })))
  assert.deepEqual([contacts.personName('u1'), contacts.publicName('u1')], ['내가 지은 이름', '민지'])
  const session = source('src/main/accounts/session.ts')
  assert.match(session, /return \{ ownerId: story\.ownerId, ownerName: publicOwner\(story\.ownerId\),/, 'a reply is prepared with it')
  assert.match(session, /enqueueStoryReply\(\{ \.\.\.pending, ownerName: publicOwner\(pending\.ownerId\) \}, validate\)/, 'and sent with it, whatever an earlier version kept')
  assert.match(session, /const publicOwner = \(uid: string\): string => this\.contacts\.publicName\(uid\) \|\| tr\('알 수 없는 사용자'\)/)
})

test('#562 a reply an earlier version prepared with the saved name leaves with the public one', () => {
  const db = new Database(':memory:'), id = '3F2504E0-4F89-41D3-9A0C-0305E82C3301'.toLowerCase(), revision = '3f2504e0-4f89-41d3-9a0c-0305e82c3302'
  db.exec(`CREATE TABLE story_reply_drafts(id TEXT PRIMARY KEY,payload TEXT,state TEXT); CREATE TABLE story_reply_texts(draft_id TEXT,text TEXT,revision TEXT); CREATE TABLE pending_directs(chat_id TEXT,peer_uid TEXT);
    CREATE TABLE intents(sequence INTEGER PRIMARY KEY,id TEXT,chat_id TEXT,wire TEXT,digest TEXT,created_at INTEGER,state TEXT,forward_operation_id TEXT)`)
  const request = { id, viewerId: me, ownerId: 'u1', ownerName: '내가 지은 이름', storyId: 's1', privacy: 'everyone', version: '1:0', expiresAt: realNow() + hour, captionPreview: '' }
  db.prepare("INSERT INTO story_reply_drafts VALUES(?,?,'prepared')").run(id, JSON.stringify(request))
  db.prepare('INSERT INTO story_reply_texts VALUES(?,?,?)').run(id, '안녕', revision)
  const pending = { ...request, state: 'prepared', text: '안녕', revision } as PendingStoryReplyDraft
  const wire = storyReplyWire({ ...pending, ownerName: '민지' }, 'chat1')
  assert.deepEqual(executeStoryReplySend(db, { kind: 'enqueue-story-reply', request: { id, revision }, wire }, me), { id, chatId: 'chat1' })
  const sent = (db.prepare('SELECT wire FROM intents').get() as { wire: string }).wire
  assert.equal(JSON.parse(sent).replyStoryOwnerName, '민지'); assert.ok(!sent.includes('내가 지은 이름'))
  // Nothing but the name may differ from what was prepared.
  db.exec("DELETE FROM intents; UPDATE story_reply_drafts SET state='prepared'"); db.prepare('UPDATE story_reply_drafts SET payload=?').run(JSON.stringify(request)); db.prepare('INSERT INTO story_reply_texts VALUES(?,?,?)').run(id, '안녕', revision)
  assert.throws(() => executeStoryReplySend(db, { kind: 'enqueue-story-reply', request: { id, revision }, wire: { ...wire, replyStoryOwnerId: 'u2' } }, me), /conflict/)
  db.close()
})

// ---- #561: a channel's story without the person behind it.
const media = `gs://${storageBucket}/stories/channel/ch1/s1.jpg`
const feedDoc = (extra: Record<string, unknown>): FirestoreDocument => doc(`${documents}/users/${me}/storyFeed/ch1_s1`, {
  ownerType: text('channel'), ownerId: text('ch1'), storyId: text('s1'), collection: text('channel'), storyPath: text('channels/ch1/stories/s1'), source: text('audience'),
  mediaURL: text(media), mediaType: text('image'), createdAt: at(realNow() - hour), expiresAt: at(realNow() + hour), ...extra })

test('#561 a channel\'s story is read when the server names the channel as its author, or no one', () => {
  for (const extra of [{}, { authorId: text('ch1') }]) assert.equal(feedStoryFromDocument(feedDoc(extra), me).authorId, 'ch1')
  assert.equal(feedStoryFromDocument(feedDoc({ authorId: text('owner1') }), me).authorId, 'owner1', 'as the server sends it today')
  const item = { id: 's1', collection: 'channel', mediaURL: media, mediaType: 'image', createdAt: { _ms: realNow() - hour }, expiresAt: { _ms: realNow() + hour } }
  assert.deepEqual(callableStories({ stories: [item, { ...item, id: 's2', authorId: 'ch1' }] }, 'channel', 'ch1').map(story => [story.storyId, story.authorId]), [['s1', 'ch1'], ['s2', 'ch1']])
  assert.deepEqual(callableStories({ stories: [{ ...item, collection: 'publicStories' }] }, 'user', 'ann'), [], 'a person\'s story still names its author')
  const { authorId: _author, ...fields } = feedDoc({}).fields as Record<string, unknown>
  assert.equal(decodeChannelStory(doc(`${documents}/channels/ch1/stories/s1`, fields), 'ch1', me, realNow())?.story.authorId, 'ch1')
})

const picture = Buffer.from('a channel story picture'), md5 = createHash('md5').update(picture).digest('base64')
function storage(storyId: string): () => void {
  const original = globalThis.fetch
  globalThis.fetch = (async (input: string | URL) => String(input).includes('authorizeMorseMediaRead')
    ? new Response(JSON.stringify({ result: { ok: true, resourceURL: media } }), { status: 200 })
    : new Response(new Uint8Array(picture), { status: 200, headers: { 'content-length': String(picture.length), 'content-type': 'image/jpeg', 'x-goog-hash': `md5=${md5}`,
      'x-goog-generation': '1', 'x-goog-metageneration': '1', 'x-goog-meta-storyId': storyId, 'x-goog-meta-ownerUid': 'the-operator' } })) as typeof fetch
  return () => { globalThis.fetch = original }
}
test('#561 its picture opens though the file names the person who put it up; another story\'s file does not', async () => {
  let restore = storage('s1')
  mock.method(FirestoreReader.prototype, 'getDocument', async () => null)
  try {
    const story = feedStoryFromDocument(feedDoc({ authorId: text('ch1') }), me)
    const feed: ChannelStoryFeed = { feedStories: () => [story] as FeedStory[], mark: () => undefined, noteRead: () => false, inFeed: () => true, storyDeleted: () => {} }
    const stories = new ChannelStories(me, auth(), () => true, () => {}, feed)
    stories.setScreen('ch1'); await settle()
    assert.deepEqual(stories.snapshot()?.ch1?.stories.map(item => item.id), ['s1'])
    const { url } = await stories.media('ch1', 's1')
    assert.deepEqual([...Buffer.from(await stories.response(url.split('/').pop()!, new Request(url)).arrayBuffer())], [...picture])
    restore(); restore = storage('another')
    await assert.rejects(downloadChannelStoryFile(auth(), 'stories/channel/ch1/s1.jpg', 's1', ['image/jpeg'], 1024, new AbortController().signal), /metadata mismatch/)
  } finally { restore(); mock.restoreAll() }
  // The video that plays while it downloads asks for the same description.
  assert.match(source('src/main/accounts/channel-stories.ts'), /grantedRange\(this\.auth, path, \{ label: 'Channel story', custom: \{ storyId: row\.story\.id \},/)
})

test('#561 a channel\'s story has no reply here (tdesktop media_stories_reply.cpp:917: none for a broadcast)', () => {
  assert.ok(!/story-reply|prepareStoryReply|답장/.test(source('src/renderer/src/channels/channel-stories.tsx')))
  assert.match(source('src/main/accounts/session.ts'), /if \(story\.privacy === 'channel'\) throw/)
})
