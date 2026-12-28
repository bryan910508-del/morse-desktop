import assert from 'node:assert/strict'
import { mock, test } from 'node:test'
import './b384-dom-stub'
import React, { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ChannelListUnavailable } from '../../src/main/accounts/channel-list-availability'
import { ChannelPosts } from '../../src/main/accounts/channel-posts'
import type { FirestoreReader, ReadCredentials, WatchEvents } from '../../src/main/network/firestore-rpc'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'
import { ChannelHome } from '../../src/renderer/src/channels/channel-home'
import { ChannelSection } from '../../src/renderer/src/channels/channel-section'
import { desktop } from '../../src/renderer/src/app/store'
import { controller } from '../../src/renderer/src/app/ui'
import { openPersonalChannel } from '../../src/renderer/src/info/personal-channel'

// #638 (the user, 12-24): «채널 나갔다 들어올 때마다 사진 계속 다시그리는데». A channel left and opened again was read from nothing and drawn from
// an empty list; what it showed is kept, in main and in the window, and only what the account may still see.
const credentials: ReadCredentials = { signal: new AbortController().signal, authorize: async () => { throw new Error('offline') } }
const at = { seconds: '1790121600', nanos: 0 }
const root = (id: string): string => `${documents}/channels/${id}`
const channel = (id: string, isPublic = false): FirestoreDocument => ({ name: root(id), updateTime: at, createTime: at, fields: { ownerId: { stringValue: 'someone' }, name: { stringValue: '채널' }, isPublic: { booleanValue: isPublic }, type: { stringValue: isPublic ? 'public' : 'private' }, createdAt: { timestampValue: at } } }) as unknown as FirestoreDocument
const post = (id: string, name: string): [string, FirestoreDocument] => [`${root(id)}/posts/${name}`, { name: `${root(id)}/posts/${name}`, updateTime: at, createTime: at, fields: { channelId: { stringValue: id }, authorId: { stringValue: 'someone' },
  text: { stringValue: name }, visibility: { stringValue: 'subscribers' }, createdAt: { timestampValue: at }, likedBy: { arrayValue: { values: [] } }, likeCount: { integerValue: '0' }, commentCount: { integerValue: '0' } } } as unknown as FirestoreDocument]
const member = (id: string, isPublic = false): [string, FirestoreDocument][] => [[root(id), channel(id, isPublic)], [`${root(id)}/subscribers/me`, { name: `${root(id)}/subscribers/me`, updateTime: at, fields: { uid: { stringValue: 'me' } } } as unknown as FirestoreDocument]]

function reading() {
  const watches: { target: string; events: WatchEvents; stopped: boolean }[] = []
  const reader = { watch: (target: unknown, _signal: AbortSignal, events: WatchEvents) => { const watch = { target: JSON.stringify(target), events, stopped: false }; watches.push(watch); events.state('loading'); return () => { watch.stopped = true } } } as unknown as FirestoreReader
  let list: 'there' | 'reading' | 'without' = 'there', openToAll = false
  const posts = new ChannelPosts('me', credentials, id => { if (list === 'reading') throw new ChannelListUnavailable('x'); if (list === 'without') throw new Error('gone'); return { doc: channel(id, openToAll), reader } }, () => {})
  const last = (id: string, feed: boolean) => watches.filter(watch => watch.target.includes(feed ? `${root(id)}"` : `${root(id)}/subscribers/me`) && watch.target.includes('structuredQuery') === feed).pop()!
  let request = 0
  const open = (id: string): string => { const requestId = `r${++request}`; posts.open({ requestId, channelId: id }); return requestId }
  const read = (id: string, ...names: string[]): void => { last(id, false).events.snapshot(new Map(member(id, openToAll))); last(id, true).events.snapshot(new Map(names.map(name => post(id, name)))) }
  const shown = (): unknown[] => [posts.snapshot?.status, posts.snapshot?.posts.map(item => item.id).sort().join()]
  return { posts, open, read, shown, last, setList: (value: typeof list) => { list = value }, setOpenToAll: () => { openToAll = true } }
}

test('#638 a channel opened again has its posts at once, and what the server says then replaces them', () => {
  const { posts, open, read, shown, last } = reading()
  const first = open('a'); assert.deepEqual(shown(), ['loading', '']); read('a', 'p1', 'p2'); posts.dismiss(first)
  open('b'); read('b', 'q1')
  open('a')
  assert.deepEqual(shown(), ['ready', 'p1,p2'], 'before either watch has answered')
  assert.equal(posts.snapshot?.scope, 'member')
  last('a', false).events.snapshot(new Map(member('a'))); assert.deepEqual(shown(), ['ready', 'p1,p2'])
  last('a', true).events.snapshot(new Map([post('a', 'p2'), post('a', 'p3')])); assert.deepEqual(shown(), ['ready', 'p2,p3'])
  last('a', true).events.state('loading'); assert.deepEqual(shown(), ['loading', ''], 'a watch that says so after its answer is believed, as before')
})

test('#638 the list read again keeps the open channel\'s posts for when it is back', () => {
  const { posts, open, read, shown, setList } = reading()
  open('a'); read('a', 'p1'); setList('reading'); posts.prune(); setList('there'); posts.prune()
  assert.deepEqual(shown(), ['ready', 'p1'])
})

test('#638 what the account may no longer see goes at once and is not kept', () => {
  const { posts, open, read, shown, last, setList } = reading()
  posts.dismiss((open('a'), read('a', 'p1'), posts.snapshot!.requestId))
  open('a'); assert.deepEqual(shown(), ['ready', 'p1'])
  last('a', false).events.snapshot(new Map([[root('a'), channel('a')]])); assert.deepEqual(shown(), ['blocked', ''], 'no longer a subscriber')
  posts.dismiss(posts.snapshot!.requestId); open('a'); assert.deepEqual(shown(), ['loading', ''])
  read('a', 'p1'); last('a', true).events.state('error'); posts.dismiss(posts.snapshot!.requestId)
  open('a'); assert.deepEqual(shown(), ['loading', ''], 'nor what the server refused')
  read('a', 'p1'); posts.dismiss(posts.snapshot!.requestId); setList('without'); open('a'); assert.deepEqual(shown(), ['blocked', ''], 'gone from the list')
})

// #996 (the review's second condition for the phones): put out of a public channel, its public posts only; what a subscriber saw is let go
// as soon as the server says so, also when the screen is closed before the public ones came.
test('#996 a public channel whose subscriber this account is no longer: what a subscriber saw is let go at once', () => {
  const { posts, open, read, shown, last, setOpenToAll } = reading(), without = () => new Map([[root('a'), channel('a', true)]])
  setOpenToAll(); posts.dismiss((open('a'), read('a', 'p1'), posts.snapshot!.requestId))
  open('a'); assert.deepEqual(shown(), ['ready', 'p1'])
  const before = last('a', true); last('a', false).events.snapshot(without())
  assert.deepEqual(shown(), ['loading', '']); assert.equal(posts.snapshot?.scope, 'public'); assert.ok(before.stopped, 'one watch at a time')
  before.events.snapshot(new Map([post('a', 'p1')])); assert.deepEqual(shown(), ['loading', ''], 'what the first watch still says is not taken')
  posts.dismiss(posts.snapshot!.requestId); open('a'); assert.deepEqual(shown(), ['loading', ''], 'closed before the public ones came')
})

test('#638 the lock forgets them, and eight channels are kept', () => {
  const { posts, open, read, shown } = reading(), visit = (id: string): void => { open(id); read(id, `${id}1`); posts.dismiss(posts.snapshot!.requestId) }
  for (let index = 0; index < 9; index++) visit(`c${index}`)
  open('c0'); assert.deepEqual(shown(), ['loading', '']); open('c1'); assert.deepEqual(shown(), ['ready', 'c11'])
  posts.dismiss(posts.snapshot!.requestId); (posts as unknown as { forget?(): void }).forget?.(); open('c1'); assert.deepEqual(shown(), ['loading', ''])
})

const external = React.useSyncExternalStore; Object.assign(React, { useSyncExternalStore: (subscribe: never, get: never) => external(subscribe, get, get) })
const picture = 'morse://app/__channel-post-picture/abc'
const tile = (id: string) => ({ id, revision: id, own: false, editableText: null, edited: false, visibility: 'public', text: '', hasMedia: true, pinned: false, pinFlag: 'unpinned', mediaCount: 1, likeCount: 0, commentCount: 0, position: { seconds: 1, nanoseconds: 0, id }, likes: { status: 'ready', selected: false, count: 0, message: '' },
  media: [{ index: 0, kind: 'image', available: true, picture: { status: 'ready', url: `${picture}/${id}`, width: 400, height: 500, video: false, blur: '' } }] })
const listed = { id: 'ch', status: 'ready', name: '채널', type: 'public', restricted: false, description: '', subscriberCount: 1, postCount: 2, hasCover: false, hasAvatar: false, avatar: null, cover: null, tags: null, discussion: null }
let revision = 0
const store = (channels: unknown): void => desktop.replace({ revision: ++revision, activeAccountUid: 'me', dialogs: [], contacts: { items: [] }, preferences: {}, channels, channelOperations: [] } as never)
const draw = (): string => renderToStaticMarkup(createElement(ChannelSection, { accountUid: 'me', channelId: 'ch', oneColumn: false, leftmost: false }))
const load = async () => await import('../../src/renderer/src/channels/kept-channels').catch(() => null) as typeof import('../../src/renderer/src/channels/kept-channels') | null

test('#638 the window draws a kept channel in the frame it opens, its pictures painted with it', async () => {
  const kept = await load(); assert.ok(kept, 'the window keeps channels')
  store({ status: 'ready', items: [listed], posts: null }); assert.match(draw(), /spinner/i); assert.doesNotMatch(draw(), /channel-tile/)
  const posts = { requestId: 'old', channelId: 'ch', authoring: null, pins: null, comments: { status: 'ready' }, scope: 'public', status: 'ready', posts: [tile('p1'), tile('p2')], media: null, message: '' }
  kept.keepChannel('me', 'ch', { posts: posts as never, mode: 'media', count: 60, scrollTop: 300, pictures: [{ src: `${picture}/p1` }] })
  assert.equal(kept.keptChannel('me', 'ch')?.posts.comments, null)
  const html = draw(); assert.equal(html.match(/class="channel-tile"/g)?.length, 2); assert.doesNotMatch(html, /channel-feed-state/)
  assert.match(html, /p1"[^>]*decoding="sync"/); assert.match(html, /p2"[^>]*decoding="async"/)
  store({ status: 'loading', items: [], posts: null }); assert.match(draw(), /channel-tile/, 'also while the list is read again')
  store({ status: 'ready', items: [], posts: null }); assert.doesNotMatch(draw(), /channel-tile/, 'not one the list no longer has')
  store({ status: 'ready', items: [{ ...listed, restricted: true }], posts: null }); assert.doesNotMatch(draw(), /channel-tile/, 'nor one the operator closed')
  kept.forgetKeptChannels(); store({ status: 'ready', items: [listed], posts: null }); assert.doesNotMatch(draw(), /channel-tile/)
})

// iOS's every-screen look of 12-25 (J): a channel with written posts said «write the first post» under its empty «미디어».
test('the empty side of a channel that has posts does not call the next one the first', async () => {
  const kept = await load(); assert.ok(kept)
  const words = (posts: unknown[], mode: 'media' | 'text'): string => { store({ status: 'ready', items: [listed], posts: null })
    kept.keepChannel('me', 'ch', { posts: { requestId: 'old', channelId: 'ch', authoring: { permission: 'allowed' }, pins: null, comments: null, scope: 'public', status: 'ready', posts, media: null, message: '' } as never, mode, count: 30, scrollTop: 0, pictures: [] })
    const html = draw(); kept.forgetKeptChannels(); return /channel-feed-state">.*?<button[^>]*>([^<]*)<\/button>/.exec(html)?.[1] ?? '' }
  assert.equal(words([{ ...tile('p1'), hasMedia: false, mediaCount: 0, media: [], text: 'one' }], 'media'), '새 게시물'); assert.equal(words([tile('p1')], 'text'), '새 게시물')
  assert.equal(words([], 'media'), '첫 게시물 쓰기')
})

test('#996 nor does the window draw a subscriber\'s posts once main knows that only the public ones are left', async context => {
  const kept = await load(); assert.ok(kept); context.mock.method(crypto, 'randomUUID', () => 'now')
  const posts = (value: object) => ({ requestId: 'now', channelId: 'ch', authoring: null, pins: null, comments: null, scope: 'member', status: 'ready', posts: [], media: null, message: '', ...value })
  kept.keepChannel('me', 'ch', { posts: posts({ posts: [tile('p1')] }) as never, mode: 'media', count: 60, scrollTop: 0, pictures: [] })
  for (const [said, drawn] of [[{ status: 'loading', scope: null }, true], [{ status: 'loading', scope: 'member' }, true], [{ status: 'loading', scope: 'public' }, false]] as const) {
    store({ status: 'ready', items: [listed], posts: posts(said) }); assert.equal(/channel-tile/.test(draw()), drawn, JSON.stringify(said))
  }
  kept.forgetKeptChannels()
})

test('#638 the channels tab: a picture it held is painted with its first frame; the lock forgets it', async () => {
  const kept = await load(); assert.ok(kept?.keepFeed, 'the window keeps the tab')
  const by = { id: 'a', name: '채널', description: '', subscriberCount: 1, avatar: null, listed: true, owned: false }, one = (id: string) => ({ channelId: 'a', id, text: '', position: { seconds: 1, nanoseconds: 0, id }, mediaCount: 1, pages: null, own: false, liked: false, likeCount: 0, commentCount: 0, promoted: false, media: [],
    image: { status: 'ready', url: `morse://app/__channel-home-image/${id}`, width: 400, height: 500, video: false, blur: '' } })
  desktop.replace({ revision: ++revision, activeAccountUid: 'me', dialogs: [], contacts: { items: [] }, preferences: {}, channels: { status: 'ready', items: [], posts: null }, channelOperations: [], channelStories: {},
    channelHome: { status: 'ready', mine: null, subscribed: [by], channels: [by], posts: [one('p1'), one('p2')], discover: { status: 'ready', trending: [], newest: [], promoted: [] }, category: null } } as never)
  const tab = (): string => renderToStaticMarkup(createElement(ChannelHome, { accountUid: 'me', query: '' }))
  kept.keepFeed('me', { scrollTop: 40, pictures: [{ src: 'morse://app/__channel-home-image/p1' }] })
  assert.match(tab(), /p1"[^>]*decoding="sync"/); assert.match(tab(), /p2"[^>]*decoding="async"/)
  kept.forgetKeptChannels(); assert.equal(kept.keptFeed('me'), null); assert.match(tab(), /p1"[^>]*decoding="async"/)
})

test('#638 what is drawn: main\'s word, but the last posts while it only reads', async () => {
  const kept = await load(); assert.ok(kept)
  const last = { status: 'ready', posts: [1] } as never, ready = { status: 'ready', posts: [2] } as never, item = { status: 'ready', restricted: false } as never
  assert.equal(kept.drawnPosts(null, last, 'ready', item), last); assert.equal(kept.drawnPosts({ status: 'loading' } as never, last, 'ready', item), last)
  assert.equal(kept.drawnPosts(ready, last, 'ready', item), ready)
  for (const status of ['blocked', 'error', 'limit']) assert.equal(kept.drawnPosts({ status } as never, last, 'ready', item)?.status, status)
  assert.equal(kept.drawnPosts(null, last, 'ready', { status: 'unavailable', restricted: false }), null)
  assert.equal(kept.drawnPosts(null, last, 'loading', null), last); assert.equal(kept.drawnPosts(null, null, 'ready', item), null)
})

// Review 12-24: left on the phone meanwhile, a channel opened from a profile was still taken as this account's own.
test('#638 a profile\'s channel waits for the list to be read again; the kept rows decide only where it does not come', async () => {
  const opened: string[] = [], ui = controller as unknown as { openChannel(id: string): void; showLayer(...args: unknown[]): void }
  ui.openChannel = id => { opened.push(`channel ${id}`) }; ui.showLayer = () => { opened.push('preview') }
  const list = (ids: string[], kept: boolean): void => store({ ...(kept ? { kept: true } : {}), status: 'ready', message: '', items: ids.map(id => ({ ...listed, id, owned: false, subscriptionListed: true })), posts: null })
  const wait = async (): Promise<void> => { for (let turn = 0; turn < 10; turn++) await new Promise(resolve => setImmediate(resolve)) }
  list(['old'], true); const left = openPersonalChannel('me', 'old'), joined = openPersonalChannel('me', 'new'); await wait(); assert.deepEqual(opened, [], 'not by the rows kept')
  list(['new'], false); await left; await joined; assert.deepEqual(opened.splice(0).sort(), ['channel new', 'preview'])
  mock.timers.enable({ apis: ['setTimeout'] }); list(['old'], true); const slow = openPersonalChannel('me', 'old'); mock.timers.tick(3001); await slow; mock.timers.reset()
  assert.deepEqual(opened, ['channel old'])
})
