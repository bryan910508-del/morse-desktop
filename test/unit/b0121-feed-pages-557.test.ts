import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import './no-line'
import './b384-dom-stub'
import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ChannelHome } from '../../src/main/accounts/channel-home'
import type { ReadCredentials } from '../../src/main/network/firestore-rpc'
import { documents } from '../../src/main/network/firestore-values'
import { FeedPagesView, feedWheelStep } from '../../src/renderer/src/channels/feed-pages'
import { WheelSteps } from '../../src/renderer/src/channels/channel-video-steps'
import { controller, ui } from '../../src/renderer/src/app/ui'
import type { ChannelHomeImage } from '../../src/shared/channel-home'

// #557 (the user 12-23, on a phone): a post of several pictures drew its first alone in the channel feed, with «1/N», and the others were reached
// in the viewer only. The card turns them: ‹ › over the picture, a sideways notch of the wheel, ← →; the frame keeps the first one's shape; a press
// opens the picture the card is on; a video's page is its thumbnail; the next picture alone is read ahead, once the card has been on screen.
const string = (stringValue: string) => ({ stringValue }), file = (path: string) => string(`gs://talky-a38c3.firebasestorage.app/${path}`), list = (values: unknown[]) => ({ arrayValue: { values } }), number = (value: number) => ({ integerValue: String(value) })
const kinds = ['image', 'image', 'video', 'image']
const media = { mediaKeys: list(['1.jpg', '2.jpg', '3.mp4', '4.jpg'].map((name, i) => file(`${kinds[i] === 'video' ? 'channel_videos' : 'channel_posts'}/a/${name}`))), mediaTypes: list(kinds.map(string)),
  thumbnailKeys: list([string(''), string(''), file('channel_video_thumbs/a/3.jpg'), string('')]), mediaWidthsPx: list([800, 1200, 720, 800].map(number)), mediaHeightsPx: list([800, 800, 1280, 800].map(number)) }
function home(fields: Record<string, unknown> = media) {
  const credentials: ReadCredentials = { signal: new AbortController().signal, authorize: () => new Promise(() => {}) }
  const channel = { id: 'a', name: 'A', owned: false, status: 'ready', version: null, publicSharing: null, hasAvatar: false, hasCover: false, avatar: null, cover: null, access: null, editableAccess: null, discussion: null, tags: null, description: '',
    subscriptionListed: true, type: 'public', subscriberCount: 10, postCount: 1, updated: { seconds: 1, nanoseconds: 0, id: 'a' } }
  const value = new ChannelHome('me', credentials, { items: () => [channel as never], status: () => 'ready', document: () => null }, () => true, () => {}), state = value as unknown as Record<string, unknown>
  const count = (fields.mediaKeys as typeof media.mediaKeys).arrayValue.values.length
  Object.assign(state, { visible: true, status: 'ready', discoverStatus: 'ready', feed: [{ channelId: 'a', promoted: false, doc: { name: `${documents}/channels/a/posts/p`, fields },
    post: { id: 'p', text: '글', position: { seconds: 9, nanoseconds: 0, id: 'p' }, mediaCount: count, likeCount: 0, commentCount: 0, visibility: 'public' } }] })
  ;(state.wantImages as () => void).call(value)
  const wanted = (): string[] => [...(value.images as unknown as { wanted: string[] }).wanted].sort()
  return { value, wanted, post: () => value.snapshot!.posts[0]! }
}

test('the card has a place for each of the post\'s pictures; a post of one has none', () => {
  const pages = home().post().pages
  assert.deepEqual(pages?.map(page => page && [page.video, page.width, page.height]), [[false, 800, 800], [false, 1200, 800], [true, 720, 1280], [false, 800, 800]])
  const single = Object.fromEntries(Object.entries(media).map(([key, value]) => [key, list(value.arrayValue.values.slice(0, 1))]))
  assert.equal(home(single).post().pages, undefined)
})

test('only the first picture is read with the feed; on screen the next one too, and turned, the one after — what was read stays', () => {
  const { value, wanted } = home()
  assert.deepEqual(wanted(), ['a/p'])
  value.showPage('a', 'p', 0); assert.deepEqual(wanted(), ['a/p', 'a/p/1'])
  value.showPage('a', 'p', 1); assert.deepEqual(wanted(), ['a/p', 'a/p/1', 'a/p/2'])
  value.showPage('a', 'p', 0); assert.deepEqual(wanted(), ['a/p', 'a/p/1', 'a/p/2'], 'turned back, nothing is let go')
  value.showPage('a', 'p', 3); assert.deepEqual(wanted(), ['a/p', 'a/p/1', 'a/p/2', 'a/p/3'], 'and none past the last')
  value.pause(true); value.showPage('a', 'gone', 1); assert.deepEqual(wanted(), [], 'a lock forgets it, a post not in the feed asks nothing')
})

const page = (width: number, height: number, video = false, status: ChannelHomeImage['status'] = 'ready'): ChannelHomeImage => ({ status, url: status === 'ready' ? `morse://app/${width}x${height}` : null, width, height, video, blur: '' })
const pages = [page(1000, 1000), page(1600, 1000), page(720, 1280, true), page(990, 1000)]
function walk(node: ReactNode, found: ReactElement<Record<string, unknown>>[] = []): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) for (const child of node) walk(child, found)
  else if (isValidElement<Record<string, unknown>>(node)) { found.push(node); walk(node.props.children as ReactNode, found) }
  return found
}
function card(at: number) {
  const calls: string[] = [], view = FeedPagesView({ pages, page: at, onTurn: step => { calls.push(`turn ${step}`) }, onOpen: () => { calls.push('open') } }), all = walk(view)
  const button = (label: string) => all.find(element => element.type === 'button' && element.props['aria-label'] === label)
  return { calls, html: renderToStaticMarkup(view), press: (label: string) => (button(label)?.props.onClick as (() => void) | undefined)?.(), has: (label: string) => Boolean(button(label)),
    key: (key: string) => { const event = { key, preventDefault: () => { calls.push('kept') }, stopPropagation: () => {} }; for (const element of all) (element.props.onKeyDown as ((e: unknown) => void) | undefined)?.(event) } }
}

test('‹ › turn the card one picture, none before the first nor after the last; the count and the dots follow', () => {
  const first = card(0), middle = card(1), last = card(3)
  assert.deepEqual([first.has('이전 사진'), first.has('다음 사진'), middle.has('이전 사진'), middle.has('다음 사진'), last.has('이전 사진'), last.has('다음 사진')], [false, true, true, true, true, false])
  middle.press('다음 사진'); middle.press('이전 사진'); assert.deepEqual(middle.calls, ['turn 1', 'turn -1'])
  assert.match(middle.html, />2\/4</); assert.match(last.html, />4\/4</)
  assert.equal(middle.html.split('<i ').length - 1, 4); assert.equal(middle.html.split('<i ')[2]!.includes('current'), true)
  middle.key('ArrowRight'); middle.key('ArrowLeft'); middle.key('ArrowUp'); assert.deepEqual(middle.calls.slice(2), ['kept', 'turn 1', 'kept', 'turn -1'])
})

test('the page drawn is the one the card is on: a video\'s is its thumbnail with the play mark, a press opens it', () => {
  const video = card(2)
  assert.match(video.html, /720x1280/); assert.doesNotMatch(video.html, /1000x1000/); assert.match(video.html, /channel-home-post-video/); assert.doesNotMatch(video.html, /<video/)
  video.press('동영상 3 열기'); assert.deepEqual(video.calls, ['open']); card(1).press('사진 2 열기')
  assert.doesNotMatch(card(1).html, /channel-home-post-video/)
})

test('the frame keeps the first picture\'s shape; one of another shape is shown whole', () => {
  for (const at of [0, 1, 2, 3]) assert.match(card(at).html, /aspect-ratio:1[;"]/, String(at))
  assert.deepEqual([0, 1, 2, 3].map(at => / class="whole"/.test(card(at).html)), [false, true, true, false])
  // The page is out of the frame's own measure: a tall picture in it neither grows it nor is cut by it.
  assert.match(readFileSync('src/renderer/src/styles/channels.css', 'utf8'), /\.channel-home-page \{ position: absolute; inset: 0; display: grid; grid-template: minmax\(0, 1fr\) \/ minmax\(0, 1fr\)/)
})

test('a sideways notch turns one picture whatever the trackpad runs on; up and down go to the list', () => {
  const steps = new WheelSteps(), push = (deltaX: number, deltaY: number, at: number) => feedWheelStep(steps, { deltaX, deltaY, deltaMode: 0, timeStamp: at })
  assert.deepEqual([push(60, 5, 0), push(60, 5, 10), push(300, 0, 20), push(300, 0, 30)], [0, 1, 0, 0])
  assert.equal(push(-150, 0, 1000), -1); assert.equal(push(20, 300, 2000), null, 'the list scrolls'); assert.equal(push(0, 0, 2010), null)
})

test('the channel opens at the picture the card was on', () => {
  controller.openChannel('a', 'p', 2); assert.deepEqual([ui().channelPostId, ui().channelPostMedia], ['p', 2])
  controller.clearChannelPost(); assert.deepEqual([ui().channelPostId, ui().channelPostMedia], [null, null])
  controller.openChannel('a', 'p'); assert.equal(ui().channelPostMedia, null)
})

// #1025: the tab left and opened again stood where it was, but every card had gone back to its first picture.
test('a card drawn again stands at the picture it was turned to; the first is not kept, and the lock forgets', async () => {
  const kept = await import('../../src/renderer/src/channels/kept-channels'), { FeedPages } = await import('../../src/renderer/src/channels/feed-pages')
  const draw = (accountUid = 'me'): string => /(\d)\/4</.exec(renderToStaticMarkup(createElement(FeedPages, { accountUid, channelId: 'a', postId: 'p', pages, filmOf: () => null, onOpen: () => {} })))![1]!
  assert.equal(draw(), '1')
  kept.keepPage('me', 'a', 'p', 2); assert.deepEqual([draw(), draw('other')], ['3', '1'])
  kept.keepPage('me', 'a', 'p', 0); assert.equal(draw(), '1')
  for (let post = 0; post <= 100; post++) kept.keepPage('me', 'a', `p${post}`, 1)
  assert.deepEqual([kept.keptPage('me', 'a', 'p0'), kept.keptPage('me', 'a', 'p100')], [0, 1], 'the last hundred')
  kept.forgetKeptChannels(); assert.equal(kept.keptPage('me', 'a', 'p100'), 0)
  const code = readFileSync('src/renderer/src/channels/feed-pages.tsx', 'utf8')
  assert.match(code, /setTurned\(next\); keepPage\(accountUid, channelId, postId, next\); say\(next\)/); assert.match(code, /say\(standing\.current\)/)
})
