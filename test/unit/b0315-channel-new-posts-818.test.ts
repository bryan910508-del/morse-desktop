import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, mock, test } from 'node:test'
import { ChannelNewPosts, channelsOutside, type ChannelNewPostHost } from '../../src/main/accounts/channel-new-posts'
import { FirestoreReader } from '../../src/main/network/firestore-rpc'
import { documents, type FirestoreDocument, type ReadDialog } from '../../src/main/network/firestore-values'
import { defaultPreferences, type Preferences } from '../../src/shared/model'

// #818 (contracts/818-channel-new-post-push.md §6 3): a subscriber outside a channel's discussion room heard of no new post here — the
// notice came from the room's copy alone. This window now listens to those channels themselves, by the phones' switch.
const text = (value: string) => ({ stringValue: value })
const at = (seconds: number) => ({ timestampValue: { seconds: String(seconds), nanos: 0 } })
const doc = (path: string, fields: Record<string, unknown>): FirestoreDocument => ({ name: `${documents}/${path}`, updateTime: { seconds: '1', nanos: 0 }, fields } as unknown as FirestoreDocument)
const channel = (id: string, last: number | null, more: Record<string, unknown> = {}) => doc(`channels/${id}`, { name: text(`채널 ${id}`), discussionChatId: text(`room-${id}`), ...(last === null ? {} : { lastPostAt: at(last) }), ...more })
const post = (id: string, postId: string, seconds: number, more: Record<string, unknown> = {}) => doc(`channels/${id}/posts/${postId}`, { channelId: text(id), authorId: text('owner'), text: text('새 글이에요'), createdAt: at(seconds), ...more })
const subscription = (id: string, mode?: string) => doc(`users/me/subscriptions/${id}`, { channelId: text(id), ...(mode ? { notificationMode: text(mode) } : {}) })
const mark = (id: string, postId: string, seconds: number) => doc(`users/me/channelReadMarks/${id}`, { maxReadPostId: text(postId), maxReadCreatedAt: at(seconds) })
const room = (channelId: string): [string, ReadDialog] => [`room-${channelId}`, { summary: { id: `room-${channelId}`, discussion: true, channelId } } as unknown as ReadDialog]
const settle = async () => { for (let turn = 0; turn < 12; turn++) await new Promise(resolve => setImmediate(resolve)) }

interface Watch { reader: unknown; names: string[]; send(...docs: FirestoreDocument[]): void; stopped: boolean }
function account(options: { preferences?: Partial<Preferences>; foreground?: boolean; mark?: FirestoreDocument; writer?: FirestoreDocument; claimed?: Set<string> } = {}) {
  const watches: Watch[] = [], shown: { title: string; body: string; silent: boolean; closed: boolean; click(): void }[] = [], opened: string[] = [], asked: string[] = []
  const state = { newest: null as FirestoreDocument | null, hidden: false, dropped: false, flashes: 0, reads: 0, claimed: options.claimed ?? new Set<string>(), foreground: options.foreground === true }
  mock.method(FirestoreReader.prototype, 'watch', function (this: unknown, target: { documents?: { documents: string[] } }, _signal: unknown, events: { snapshot(rows: Map<string, FirestoreDocument>): void }) {
    const item: Watch = { reader: this, names: target.documents?.documents ?? ['subscriptions'], stopped: false, send: (...docs) => { if (!item.stopped) events.snapshot(new Map(docs.map(value => [value.name, value]))) } }
    watches.push(item); return () => { item.stopped = true }
  })
  // A reader closed ends every listen on it.
  mock.method(FirestoreReader.prototype, 'close', function (this: unknown) { for (const item of watches) if (item.reader === this) item.stopped = true })
  mock.method(FirestoreReader.prototype, 'query', async () => { state.reads++; return state.newest ? [state.newest] : [] })
  mock.method(FirestoreReader.prototype, 'getDocument', async (name: string) => {
    asked.push(name.slice(documents.length + 1))
    if (name.endsWith('/writer/author')) { if (!options.writer) throw new Error('refused'); return options.writer }
    return options.mark ?? null
  })
  const host = { preferences: () => ({ ...defaultPreferences, notifications: true, flashOnNotification: true, notificationSound: true, showNotificationPreview: true, ...options.preferences }), locked: () => false,
    dropped: () => state.dropped, hidden: () => state.hidden, appActive: () => false, alert: () => { state.flashes++ }, foreground: () => state.foreground, open: (id: string) => { opened.push(id) },
    show: (content: { title: string; body: string; silent: boolean }, click: () => void) => { const item = { title: content.title, body: content.body, silent: content.silent, closed: false, click }; shown.push(item); return () => { item.closed = true } } } as unknown as ChannelNewPostHost
  const news = new ChannelNewPosts('me', { signal: new AbortController().signal } as never, host, async command => {
    const key = `${command.chatId}/${command.messageId}`; if (state.claimed.has(key)) return false; state.claimed.add(key); return true })
  const live = (part: string) => watches.filter(item => !item.stopped && item.names.some(name => name.includes(part)))
  return { news, state, watches, shown, opened, asked, live, says: () => shown.map(({ title, body, silent }) => ({ title, body, silent })) }
}
// The channel c1, subscribed to and outside its room, seen once with a post of time 10.
async function following(options: Parameters<typeof account>[0] = {}, mode?: string) {
  const it = account(options)
  it.news.setOn(true); it.news.observe(new Map())
  it.live('subscriptions')[0]!.send(subscription('c1', mode)); it.live('channels/c1')[0]!.send(channel('c1', 10)); await settle()
  return { ...it, arrive: async (postId: string, seconds: number, more: Record<string, unknown> = {}) => {
    it.state.newest = post('c1', postId, seconds, more); it.live('/channels/c1').find(item => item.names[0]!.endsWith('/channels/c1'))!.send(channel('c1', seconds)); await settle() } }
}
afterEach(() => mock.restoreAll())

test('a channel is told from itself only while its room is not among the chats', () => {
  assert.deepEqual(channelsOutside(['c2', 'c1', 'c3'], new Map([room('c2')]).values()), ['c1', 'c3'])
})

test('with the switch off nothing is listened to; turned on, the subscriptions are, and then the channels outside', async () => {
  const it = account()
  it.news.observe(new Map([room('c2')]))
  assert.equal(it.watches.length, 0); assert.equal(it.news.follows('c1'), false)
  it.news.setOn(true)
  assert.deepEqual(it.watches.map(item => item.names), [['subscriptions']])
  it.watches[0]!.send(subscription('c1'), subscription('c2'))
  assert.deepEqual(it.live('/channels/').map(item => item.names), [[`${documents}/channels/c1`]])
  assert.equal(it.news.follows('c1'), true)
  it.news.setOn(false)
  assert.equal(it.watches.every(item => item.stopped), true); assert.equal(it.news.follows('c1'), false)
})

test('a new post shows the channel and its words, once, and opens the channel', async () => {
  const it = await following()
  assert.equal(it.shown.length, 0, 'what was there when first seen is only remembered')
  await it.arrive('p2', 20)
  assert.deepEqual(it.says(), [{ title: '채널 c1', body: '새 글이에요', silent: false }]); assert.equal(it.state.flashes, 1)
  assert.deepEqual([...it.state.claimed], ['room-c1/chpost_p2'], 'the name the room’s copy is told under')
  await it.arrive('p2', 20); assert.equal(it.shown.length, 1)
  it.shown[0]!.click()
  assert.deepEqual(it.opened, ['c1']); assert.equal(it.shown[0]!.closed, true)
})

test('a newest post deleted tells nothing, nor the one before it again', async () => {
  const it = await following()
  await it.arrive('p2', 20); await it.arrive('p1', 10); await it.arrive('p2', 20)
  assert.equal(it.shown.length, 1); assert.equal(it.state.reads, 1)
})

test('a post without words says what it is', async () => {
  const it = await following(), media = (kind: string) => ({ text: text(''), mediaTypes: { arrayValue: { values: [text(kind)] } } })
  await it.arrive('p2', 20, media('image')); await it.arrive('p3', 30, media('video')); await it.arrive('p4', 40, { text: text('') })
  assert.deepEqual(it.shown.map(item => item.body), ['📷 새 사진 게시물', '🎬 새 영상 게시물', '새 게시물이 올라왔어요'])
})

test('with the previews off it says the name alone, or neither', async () => {
  for (const [names, title] of [[true, '채널 c1'], [false, 'Morse']] as const) {
    const it = await following({ preferences: { showNotificationPreview: false, showNotificationName: names } }); await it.arrive('p2', 20)
    assert.deepEqual(it.says(), [{ title, body: '새 게시물이 올라왔어요', silent: false }]); mock.restoreAll()
  }
})

test('the channel’s own setting: off tells nothing, silent tells without sound or flash', async () => {
  const off = await following({}, 'off'); await off.arrive('p2', 20)
  assert.deepEqual([off.shown.length, off.state.flashes, off.state.reads], [0, 0, 0])
  mock.restoreAll()
  const quiet = await following({}, 'silent'); await quiet.arrive('p2', 20)
  assert.deepEqual([quiet.says(), quiet.state.flashes], [[{ title: '채널 c1', body: '새 글이에요', silent: true }], 0])
})

test('nothing is told with the channel notices off, of a channel being read, or while the computer sleeps', async () => {
  for (const options of [{ preferences: { notifyChannel: false } }, { foreground: true }, { preferences: { notifications: false, flashOnNotification: false } }]) {
    const it = await following(options); await it.arrive('p2', 20)
    assert.deepEqual([it.shown.length, it.state.flashes], [0, 0]); mock.restoreAll()
  }
  const asleep = await following(); asleep.state.dropped = true; await asleep.arrive('p2', 20); assert.equal(asleep.shown.length, 0)
})

test('a post read elsewhere already, told through the room already, or written by this account is not told', async () => {
  const read = await following({ mark: mark('c1', 'p2', 20) }); await read.arrive('p2', 20); assert.equal(read.shown.length, 0); mock.restoreAll()
  const older = await following({ mark: mark('c1', 'p1', 10) }); await older.arrive('p2', 20); assert.equal(older.shown.length, 1); mock.restoreAll()
  const told = await following({ claimed: new Set(['room-c1/chpost_p2']) }); await told.arrive('p2', 20); assert.equal(told.shown.length, 0); mock.restoreAll()
  const own = await following(); await own.arrive('p2', 20, { authorId: text('me') }); assert.equal(own.shown.length, 0); mock.restoreAll()
  const moved = await following({ writer: doc('w', { uid: text('me') }) }); await moved.arrive('p2', 20, { authorId: text('c1') }); assert.equal(moved.shown.length, 0); mock.restoreAll()
  const others = await following(); await others.arrive('p2', 20, { authorId: text('c1') }); assert.equal(others.shown.length, 1, 'who wrote it is refused to a subscriber')
})

test('the banner goes when its post is read, deleted or edited, and stays while it is only liked', async () => {
  const ends: [string, (it: Awaited<ReturnType<typeof following>>) => FirestoreDocument[], boolean][] = [
    ['read', () => [post('c1', 'p2', 20), mark('c1', 'p2', 20)], true], ['deleted', () => [], true], ['edited', () => [post('c1', 'p2', 20, { text: text('고친 글') })], true],
    ['liked', () => [post('c1', 'p2', 20, { likeCount: { integerValue: '1' } }), mark('c1', 'p1', 10)], false]]
  for (const [what, rows, closed] of ends) {
    const it = await following(); await it.arrive('p2', 20)
    it.live('/posts/p2')[0]!.send(...rows(it)); assert.equal(it.shown[0]!.closed, closed, what); mock.restoreAll()
  }
})

test('the app’s lock hides the channel and the words, and takes a banner that says them', async () => {
  const it = await following()
  await it.arrive('p2', 20); it.state.hidden = true; it.news.lockChanged()
  assert.equal(it.shown[0]!.closed, true)
  await it.arrive('p3', 30)
  assert.deepEqual(it.says()[1], { title: 'Morse', body: '새 게시물이 올라왔어요', silent: false })
  it.news.lockChanged(); assert.equal(it.shown[1]!.closed, false)
})

test('a line lost and back tells the post that came meanwhile, and keeps looking at the banner shown', async () => {
  const it = await following()
  await it.arrive('p2', 20); it.news.pause()
  assert.equal(it.watches.every(item => item.stopped), true); assert.equal(it.shown[0]!.closed, false)
  it.news.observe(new Map()); it.live('subscriptions')[0]!.send(subscription('c1'))
  it.live('/posts/p2')[0]!.send(); assert.equal(it.shown[0]!.closed, true, 'deleted meanwhile')
  await it.arrive('p3', 30); assert.equal(it.shown.length, 2)
})

test('a room joined again takes the channel back to the room; one left is first only remembered', async () => {
  const it = await following()
  it.news.observe(new Map([room('c1')]))
  assert.equal(it.live('/channels/c1').length, 0)
  it.news.observe(new Map()); await it.arrive('p2', 20); assert.equal(it.shown.length, 0)
  await it.arrive('p3', 30); assert.equal(it.shown.length, 1)
})

test('the account: the switch, the chats, the read mark, the lock and the settings reach it', () => {
  const session = readFileSync(join(process.cwd(), 'src/main/accounts/session.ts'), 'utf8'), main = readFileSync(join(process.cwd(), 'src/main/index.ts'), 'utf8')
  assert.match(session, /setOn\(featureOn\('channel_new_post_push', rows\.get\(switchNames\[2\]!\) \?\? null, rows\.get\(switchNames\[1\]!\) \?\? null\)\)/)
  assert.match(session, /this\.joinApprovals\.resume\(\)\n\s+this\.channelNewPosts\.observe\(index\)/)
  assert.match(session, /const joined = this\.channelNewPosts\.follows\(channelId\) \|\| /)
  assert.match(session, /foreground: channelId => events\.canRead\(\) && this\.channels\.reading\(channelId\)/)
  assert.equal(session.split('this.channelNewPosts.lockChanged()').length - 1, 2); assert.equal(session.split('this.channelNewPosts.clearShown()').length - 1, 3)
  assert.match(main, /'notifyChannel' in update \|\| 'inAppNotifications' in update\) for \(const session of accounts\.all\) session\.notificationPreferencesChanged\(\)/)
})
