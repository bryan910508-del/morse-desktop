import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import './b384-dom-stub'
import { ChannelHome, type HiddenFeedPosts } from '../../src/main/accounts/channel-home'
import { type MediaCache, registerMediaCache } from '../../src/main/accounts/media-cache'
import type { ReadCredentials } from '../../src/main/network/firestore-rpc'
import { documents } from '../../src/main/network/firestore-values'
import { feedMediaPosts } from '../../src/renderer/src/channels/channel-media-viewer'
import { channelVideoStops, videoStep } from '../../src/renderer/src/channels/channel-video-steps'
import type { ChannelHomeSnapshot } from '../../src/shared/channel-home'

// #621 (the user 12-23 «데스크탑은 미리보기 게시물 누르면 왜 채널로 들어가? 바로 풀 화면으로 가는게 좋지 않아?»): a picture or video of the channel feed opens the
// full-screen viewer over the feed, as on iOS (ChannelFeedView+Table.swift:205 onOpenFullscreen) — not the channel it is of.
const string = (stringValue: string) => ({ stringValue }), list = (values: unknown[]) => ({ arrayValue: { values } }), number = (value: number) => ({ integerValue: String(value) })
const png = Buffer.alloc(64, 7); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 40, 0, 0, 0, 40]).copy(png)
const feedPost = (channelId: string, id: string, seconds: number, kinds: ('image' | 'video')[]) => ({ channelId, promoted: false, doc: { name: `${documents}/channels/${channelId}/posts/${id}`, fields: {
  mediaKeys: list(kinds.map((kind, i) => string(`gs://talky-a38c3.firebasestorage.app/${kind === 'video' ? 'channel_videos' : 'channel_posts'}/${channelId}/${id}-${i}.${kind === 'video' ? 'mp4' : 'jpg'}`))), mediaTypes: list(kinds.map(string)),
  thumbnailKeys: list(kinds.map((kind, i) => string(kind === 'video' ? `gs://talky-a38c3.firebasestorage.app/channel_video_thumbs/${channelId}/${id}-${i}.jpg` : ''))), mediaWidthsPx: list(kinds.map(() => number(800))), mediaHeightsPx: list(kinds.map(() => number(600))) } },
  post: { id, text: `${id} 글`, own: false, revision: 'a'.repeat(64), position: { seconds, nanoseconds: 0, id }, mediaCount: kinds.length, likeCount: 0, commentCount: 0, visibility: 'public' } })
function home() {
  const credentials = { signal: new AbortController().signal, authorize: () => new Promise(() => {}) } as unknown as ReadCredentials
  registerMediaCache(credentials, { read: async () => Buffer.from(png), write: () => {} } as unknown as MediaCache)
  const channel = (id: string) => ({ id, name: `채널 ${id}`, owned: false, status: 'ready', avatar: null, description: '', type: 'public', subscriberCount: 1, updated: { seconds: 1, nanoseconds: 0, id } }) as never
  const gone = new Set<string>(), hidden: HiddenFeedPosts = { has: (channelId, postId) => gone.has(`${channelId}/${postId}`), count: () => 0, ready: async () => {}, resume: () => {}, pause: () => {} }
  const value = new ChannelHome('me', credentials, { items: () => [channel('a'), channel('b')], status: () => 'ready', document: () => null }, () => true, () => {}, null, hidden), state = value as unknown as Record<string, unknown>
  Object.assign(state, { visible: true, status: 'ready', discoverStatus: 'ready', loadedAt: Date.now(), feed: [feedPost('a', 'p1', 30, ['image', 'image']), feedPost('b', 'p2', 20, ['video']), feedPost('a', 'p3', 10, ['image', 'video'])] })
  return { value, gone, state, refreshed: (value as unknown as { refreshed(channelId: string, postId: string, doc: null): void }).refreshed.bind(value) }
}
const ask = (channelId: string, postId: string, index = 0, selectionId = 's1') => ({ requestId: 'r1', channelId, postId, revision: 'a'.repeat(64), index, selectionId, presentation: 'image' as const })

test('a picture of the feed is read without its channel being open, the page pressed and no address of a file in what the window gets', async () => {
  const { value } = home(), posts = value.snapshot!.posts
  assert.deepEqual(posts[0]!.media.map(item => [item.index, item.kind, item.available, item.width]), [[0, 'image', true, 800], [1, 'image', true, 800]])
  assert.doesNotMatch(JSON.stringify(posts), /channel_posts\/|channel_videos\//)
  await value.openMedia(ask('a', 'p1', 1))
  assert.deepEqual([value.viewer?.postId, value.viewer?.media?.status, value.viewer?.media?.index], ['p1', 'ready', 1])
  const url = new URL(value.viewer.media!.url!); assert.match(url.pathname, /^\/__channel-home-media\//)
  assert.equal((await value.media.response(url.pathname.slice('/__channel-home-media/'.length), new Request(url))).status, 200)
  await assert.rejects(value.openMedia(ask('a', 'nothing'))); value.closeAll()
})

test('what is open stands though the tab is left or newer posts push it out; hidden, deleted or locked, it goes', async () => {
  const { value, gone, state, refreshed } = home()
  await value.openMedia(ask('a', 'p1')); value.close()
  assert.equal(value.snapshot, null); assert.equal(value.viewer.media?.status, 'ready', 'the tab is left')
  state.feed = [feedPost('b', 'p9', 99, ['image'])]; assert.deepEqual([value.viewer.postId, value.viewer.media?.status], ['p1', 'ready'], 'pushed out of the feed')
  gone.add('a/p1'); assert.deepEqual(value.viewer, { postId: null, media: null }, 'hidden'); gone.clear()
  refreshed('a', 'p1', null); assert.deepEqual(value.viewer, { postId: null, media: null }, 'deleted')
  await value.openMedia(ask('b', 'p9')); value.pause(true); assert.deepEqual(value.viewer, { postId: null, media: null }, 'locked')
  value.closeAll()
})

test('the viewer goes through the feed\'s own videos, each with its channel; the one shown keeps its place when the feed no longer has it', () => {
  const { value } = home(), feed = value.snapshot as ChannelHomeSnapshot, posts = feedMediaPosts(feed)
  assert.deepEqual(posts.map(post => [post.id, post.from?.id, post.from?.name]), [['p1', 'a', '채널 a'], ['p2', 'b', '채널 b'], ['p3', 'a', '채널 a']])
  assert.deepEqual(channelVideoStops(posts), [{ postId: 'p2', index: 0 }, { postId: 'p3', index: 1 }])
  assert.deepEqual(videoStep(posts, { postId: 'p2', index: 0 }, 1), { postId: 'p3', index: 1 })
  const without = { ...feed, posts: feed.posts.filter(post => post.id !== 'p2') }
  assert.deepEqual(feedMediaPosts(without, posts[1]).map(post => post.id), ['p1', 'p2', 'p3']); assert.deepEqual(feedMediaPosts(without).map(post => post.id), ['p1', 'p3'])
  value.closeAll()
})

test('on the card a picture opens the viewer at the page shown, the words the post, the name the channel', () => {
  const card = readFileSync('src/renderer/src/channels/channel-home.tsx', 'utf8')
  assert.match(card, /pages=\{pages\} onOpen=\{view\}/); assert.match(card, /if \(shown\?\.from && item\?\.available\) showFeedMedia\(accountUid, .*, item\.index\); else open\(\)/)
  assert.match(card, /\{text && <button type="button" className=\{`channel-home-post-body.*onClick=\{open\}/); assert.match(card, /className="channel-home-post-header" onClick=\{\(\) => openChannel\(accountUid, channel\.id, channel\.listed\)\}/)
  const viewer = readFileSync('src/renderer/src/channels/channel-media-viewer.tsx', 'utf8')
  assert.match(viewer, /useProtectedLayer\(copyProtected\)/, 'a channel that is not public stays out of screenshots though its feed is left')
  // Opened again by itself only when its own list is read: the feed's here, not that of a channel left open under it.
  assert.match(viewer, /const reading = useDesktop\(state => \(surface === 'feed' \? state\?\.channelHome\?\.status : surface === 'public-preview' \? state\?\.channelPublicPreview\?\.postStatus : state\?\.channels\?\.posts\?\.status\) === 'loading'\)/)
})
