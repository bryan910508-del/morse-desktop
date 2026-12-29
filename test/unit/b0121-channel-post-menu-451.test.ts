import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { ChannelHome } from '../../src/main/accounts/channel-home'
import { HiddenPosts, hiddenPostsOf, type HiddenPostsPort } from '../../src/main/accounts/hidden-posts'
import { hidePostWrite } from '../../src/main/network/hidden-post-write'
import { documents, type FirestoreDocument, type WireObject } from '../../src/main/network/firestore-values'
import type { HiddenPostRow } from '../../src/main/storage/hidden-post-table'
import type { ReadCredentials } from '../../src/main/network/firestore-rpc'
import type { ChannelSummary } from '../../src/shared/channels'
import { channelPostMenuRows } from '../../src/renderer/src/channels/post-menu-rows'

// #451 (contracts/451-channel-post-menu.md): «•••» on a post of the first list, with «이 게시물 숨기기», «구독 취소» and «신고»; a hidden post is kept on the account.
const name = `${documents}/users/me/private/chatSettings`
const at = (seconds: number): WireObject => ({ timestampValue: { seconds: String(seconds), nanos: 0 } })
const map = (fields: Record<string, WireObject>): WireObject => ({ mapValue: { fields } })
const settings = (posts: Record<string, Record<string, WireObject>>): FirestoreDocument =>
  ({ name, fields: { defaultAutoDeleteSeconds: { integerValue: '60' }, hiddenPosts: map(Object.fromEntries(Object.entries(posts).map(([id, value]) => [id, map(value)]))) } }) as unknown as FirestoreDocument
const turn = (): Promise<void> => new Promise(resolve => setImmediate(resolve))

function port(kept: HiddenPostRow[] = []) {
  const state = { writes: [] as { channelId: string; postId: string; hide: boolean; dropped: { channelId: string; postId: string }[] }[], saved: [] as HiddenPostRow[][],
    fail: [] as boolean[], gate: null as Promise<void> | null, show: (_: FirestoreDocument | null): void => {}, watching: 0, now: 5000_000, changes: [] as (string | null)[] }
  const value: HiddenPostsPort = {
    watch: show => { state.watching++; state.show = show; return () => { state.watching-- } },
    write: async change => { state.writes.push(change); const fail = state.fail.shift(); if (state.gate) await state.gate; if (fail) throw new Error('refused') },
    read: async () => kept, save: async rows => { state.saved.push(rows) }, now: () => state.now
  }
  return { state, hidden: new HiddenPosts(value, () => true, channelId => { state.changes.push(channelId) }) }
}

test('hiding writes only that post of the account\'s list, at the server\'s time; undo takes only that one away', () => {
  const path = 'hiddenPosts.`-ch_1`.`post-2`'
  assert.deepEqual(hidePostWrite('me', { channelId: '-ch_1', postId: 'post-2', hide: true, dropped: [{ channelId: 'old', postId: 'p-0' }] }),
    { update: { name, fields: {} }, updateMask: { fieldPaths: ['hiddenPosts.`old`.`p-0`'] }, updateTransforms: [{ fieldPath: path, setToServerValue: 'REQUEST_TIME' }] })
  assert.deepEqual(hidePostWrite('me', { channelId: '-ch_1', postId: 'post-2', hide: false, dropped: [] }), { update: { name, fields: {} }, updateMask: { fieldPaths: [path] } })
})

test('the account\'s list is read leniently: what is not a map or a time is skipped, a time not yet given is the newest', () => {
  const read = hiddenPostsOf(settings({ a: { one: at(10), bad: { stringValue: 'x' }, fresh: { nullValue: 'NULL_VALUE' } }, b: { two: at(20) } }))
  assert.deepEqual([...read], [['a/one', 10000], ['a/fresh', Infinity], ['b/two', 20000]])
  for (const doc of [null, { name, fields: {} }, { name, fields: { hiddenPosts: { stringValue: 'x' } } }, { name, fields: { hiddenPosts: map({ a: { integerValue: '1' } }) } }])
    assert.equal(hiddenPostsOf(doc as unknown as FirestoreDocument).size, 0)
})

test('a post is hidden at once, kept through the account\'s own answer, and comes back when the write is refused', async () => {
  const { state, hidden } = port()
  hidden.resume(); state.show(settings({}))
  const done = hidden.set('ch', 'p', true)
  assert.equal(hidden.has('ch', 'p'), true)
  await done
  state.show(settings({})) // an older answer still on its way
  assert.equal(hidden.has('ch', 'p'), true)
  state.show(settings({ ch: { p: at(5000) } })); state.show(settings({})) // another device undid it
  assert.equal(hidden.has('ch', 'p'), false)
  state.fail.push(true)
  await assert.rejects(hidden.set('ch', 'q', true))
  assert.equal(hidden.has('ch', 'q'), false)
})

test('undo pressed while the hide is still on its way: both are written in that order and the post stays', async () => {
  const { state, hidden } = port()
  let open = (): void => {}
  state.gate = new Promise(resolve => { open = resolve })
  state.fail.push(true) // the hide is refused, but the user has already taken it back
  const first = hidden.set('ch', 'p', true); await turn()
  const second = hidden.set('ch', 'p', false)
  assert.equal(hidden.has('ch', 'p'), false)
  open(); await Promise.all([first, second])
  assert.deepEqual(state.writes.map(item => item.hide), [true, false]); assert.equal(hidden.has('ch', 'p'), false)
})

test('five hundred at most: the oldest goes in the same write', async () => {
  const { state, hidden } = port()
  hidden.resume(); state.show(settings({ ch: Object.fromEntries(Array.from({ length: 500 }, (_, index) => [`p${index}`, at(100 + index)])) }))
  await hidden.set('other', 'new', true)
  assert.deepEqual(state.writes[0]!.dropped, [{ channelId: 'ch', postId: 'p0' }])
  assert.equal(hidden.has('ch', 'p0'), false); assert.equal(hidden.has('ch', 'p1'), true)
  await hidden.set('other', 'new', true); assert.deepEqual(state.writes[1]!.dropped, [])
})

test('without an answer the list this device kept is used, and an answer is kept for the next time', async () => {
  const { state, hidden } = port([{ channelId: 'ch', postId: 'p', at: 1000 }])
  hidden.resume(); await hidden.ready(1000)
  assert.equal(hidden.has('ch', 'p'), true); assert.equal(hidden.count('ch'), 1)
  state.show(settings({ ch: { q: at(7) } }))
  assert.equal(hidden.has('ch', 'p'), false)
  assert.deepEqual(state.saved.at(-1), [{ channelId: 'ch', postId: 'q', at: 7000 }])
  hidden.pause(); assert.equal(state.watching, 0)
})

const credentials: ReadCredentials = { signal: new AbortController().signal, authorize: async () => { throw new Error('unused') } }
const summary = (id: string, owned: boolean): ChannelSummary => ({
  id, name: id, owned, status: 'ready', version: null, publicSharing: null, hasAvatar: false, hasCover: false, avatar: null, cover: null, access: null, editableAccess: null,
  discussion: null, tags: null, description: '', subscriptionListed: !owned, type: 'public', subscriberCount: 10, postCount: 1, updated: { seconds: 1, nanoseconds: 0, id }
})
const feedPost = (channelId: string, id: string, seconds: number, promoted = false) => ({
  channelId, promoted, doc: { name: `${documents}/channels/${channelId}/posts/${id}`, fields: {} },
  post: { id, text: id, position: { seconds, nanoseconds: 0, id }, mediaCount: 0, likeCount: 1, commentCount: 0, visibility: 'public', own: false }
})
function home(hidden: string[], items = [summary('a', false), summary('b', false)]) {
  const value = new ChannelHome('me', credentials, { items: () => items, status: () => 'ready', document: () => null }, () => true, () => {}, null,
    { has: (channelId, postId) => hidden.includes(`${channelId}/${postId}`), count: channelId => hidden.filter(key => key.startsWith(`${channelId}/`)).length, ready: async () => {}, resume: () => {}, pause: () => {} })
  Object.assign(value as unknown as Record<string, unknown>, { visible: true, status: 'ready', discoverStatus: 'ready' })
  return { home: value, state: value as unknown as Record<string, unknown> }
}

test('the first list leaves a hidden post out, a promoted one too, and the next post takes its place', () => {
  const hidden: string[] = [], { home: value, state } = home(hidden, Array.from({ length: 8 }, (_, index) => summary(`c${index}`, false)))
  state.feed = Array.from({ length: 24 }, (_, index) => feedPost(`c${index % 8}`, `p${index}`, 1000 - index))
  state.boosted = [feedPost('c0', 'ad', 10, true)]
  const ids = (): string[] => value.snapshot!.posts.map(post => post.id)
  // #891: the list has no end of its own any more (it was twenty).
  assert.deepEqual(ids(), ['ad', ...Array.from({ length: 24 }, (_, index) => `p${index}`)])
  hidden.push('c1/p1', 'c0/ad')
  assert.deepEqual(ids(), Array.from({ length: 24 }, (_, index) => `p${index}`).filter(id => id !== 'p1'))
})

test('a channel no longer subscribed leaves the first list with all its posts, a promoted one stays', () => {
  const items = [summary('a', false), summary('b', false)], { home: value, state } = home([], items)
  state.others = new Map([['a', { name: `${documents}/channels/a`, fields: { name: { stringValue: 'A' }, ownerId: { stringValue: 'x' }, createdAt: at(1), isPublic: { booleanValue: true } } }]])
  state.feed = [feedPost('a', 'a1', 30), feedPost('b', 'b1', 20)]; state.boosted = [feedPost('a', 'ad', 10, true)]
  items.shift()
  assert.deepEqual(value.snapshot!.posts.map(post => post.id), ['ad', 'b1'])
})

test('the rows: not on the owner\'s posts, «구독 취소» only where the account subscribes', () => {
  assert.deepEqual(channelPostMenuRows({ own: false, owned: false, subscribed: true, firstList: true }), ['hide', 'unsubscribe', 'report'])
  assert.deepEqual(channelPostMenuRows({ own: false, owned: false, subscribed: false, firstList: true }), ['hide', 'report'])
  assert.deepEqual(channelPostMenuRows({ own: true, owned: true, subscribed: false, firstList: true }), [])
  assert.deepEqual(channelPostMenuRows({ own: true, owned: false, subscribed: true, firstList: true }), ['unsubscribe'])
  assert.deepEqual(channelPostMenuRows({ own: false, owned: true, subscribed: false, firstList: true }), ['report'])
  // #1090: hidden, a post still stands in its channel, so the channel's screen, the picture and the preview do not offer it.
  assert.deepEqual(channelPostMenuRows({ own: false, owned: false, subscribed: true, firstList: false }), ['unsubscribe', 'report'])
  assert.match(readFileSync('src/renderer/src/channels/channel-home.tsx', 'utf8'), /postSafetyItems\(accountUid, channel, \{ id: post\.id, own \}, true\)/)
  for (const path of ['channels/channel-media-viewer.tsx', 'channels/channel-section.tsx', 'channels/channel-discovery-box.tsx']) assert.doesNotMatch(readFileSync(`src/renderer/src/${path}`, 'utf8'), /postSafetyItems\([^\n]*, true\)/)
  // The menu's word is a thing to do, not a noun.
  assert.deepEqual(['en', 'ru'].map(language => (JSON.parse(readFileSync(`src/shared/i18n/${language}.json`, 'utf8')) as Record<string, unknown>)['번역']), ['Translate', 'Перевести'])
})

test('the menu is on the list\'s rows, the enlarged picture and the channel\'s screen; a report sent hides the post too', () => {
  const source = (path: string): string => readFileSync(`src/renderer/src/${path}`, 'utf8')
  const list = source('channels/channel-home.tsx')
  assert.match(list, /onContextMenu=\{event => \{ event\.preventDefault\(\); menu\(pointFor\(event\)\) \}\}/)
  assert.match(list, /className="icon-button small channel-home-post-more" aria-label=\{tr\('더 보기', \[\], 'menu'\)\}/)
  for (const path of ['channels/channel-home.tsx', 'channels/channel-media-viewer.tsx', 'channels/channel-section.tsx', 'channels/channel-discovery-box.tsx']) assert.match(source(path), /\.\.\.postSafetyItems\(accountUid, /, path)
  assert.match(source('boxes/report-box.tsx'), /if \(target\.type === 'post' && target\.channelId\) hidePost\(accountUid, target\.channelId, target\.targetId, true\)/)
  const worker = readFileSync('src/main/storage/delivery-worker.ts', 'utf8')
  assert.equal(worker.split('DELETE FROM hidden_posts;').length, 3, 'signed out or purged, the list kept here goes')
})

test('#1091: a kind of chat and a privacy rule are named for all of them, not for one', () => {
  const words = (language: string): Record<string, unknown> => JSON.parse(readFileSync(`src/shared/i18n/${language}.json`, 'utf8')) as Record<string, unknown>
  const rows = ['개인 대화\u0004notify', '그룹\u0004notify', '채널\u0004notify', '전달된 메시지\u0004privacy']
  assert.deepEqual(rows.map(row => words('en')[row]), ['Private chats', 'Groups', 'Channels', 'Forwarded Messages'])
  assert.deepEqual(rows.map(row => words('ru')[row]), ['Личные чаты', 'Группы', 'Каналы', 'Пересылка сообщений'])
  // A forwarded message's own mark stays one message.
  assert.equal(words('en')['전달된 메시지'], 'Forwarded message')
  const settings = readFileSync('src/renderer/src/settings/settings-box.tsx', 'utf8')
  assert.match(settings, /tr\('채널', \[\], 'notify'\)/)
  assert.match(settings, /tr\('전달된 메시지', \[\], 'privacy'\)/)
  assert.match(readFileSync('src/renderer/src/settings/security-boxes.tsx', 'utf8'), /title: tr\('전달된 메시지', \[\], 'privacy'\)/)
})
