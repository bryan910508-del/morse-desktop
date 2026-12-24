import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'
import './b384-dom-stub'
import React, { createElement, type FunctionComponent } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ChannelSidePanel } from '../../src/renderer/src/channels/channel-info-panel'
import { ChannelInquiryPanel, InquiryPeerPanel } from '../../src/renderer/src/channels/channel-inquiry-panel'
import { ChannelSection } from '../../src/renderer/src/channels/channel-section'
import { openComments } from '../../src/renderer/src/channels/channel-ui'
import { ChannelsWidget } from '../../src/renderer/src/channels/channels-widget'
import * as feed from '../../src/renderer/src/channels/feed-pages'
import { desktop } from '../../src/renderer/src/app/store'
import { controller, ui } from '../../src/renderer/src/app/ui'

// #639 (the user, 12-24): «채널에서는 손동작으로 뒤로가기 안된다». Two fingers to the right over a channel, its panels and the channels tab go a
// step back, as over a chat and its info (#293 · B58). The real surfaces, their wheel listener on a stand-in element.
type Effect = { run: () => unknown; deps: readonly unknown[] | undefined }
const external = React.useSyncExternalStore; let effects: Effect[] = []
Object.assign(React, { useSyncExternalStore: (subscribe: never, get: never) => external(subscribe, get, get), useEffect: (run: () => unknown, deps?: readonly unknown[]) => { effects.push({ run, deps }) } })
const channel = { id: 'ch', status: 'ready', name: '채널', type: 'public', restricted: false, description: '', subscriberCount: 1, postCount: 0, hasCover: false, hasAvatar: false, avatar: null, cover: null, tags: null, discussion: null }
let revision = 0, closed = 0
const store = (extra: Record<string, unknown> = {}): void => desktop.replace({ revision: ++revision, activeAccountUid: 'me', dialogs: [], contacts: { items: [] }, preferences: {}, channelOperations: [], inquirySends: [], inquiryRows: [],
  channels: { status: 'ready', items: [channel], posts: null }, channelInquiries: { list: null, thread: null }, ...extra } as never)
beforeEach(() => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] }); closed = 0; store()
  Object.assign(globalThis, { window: Object.assign(globalThis.window ?? {}, { morse: { recordSwipe: async () => {}, closeChannelCategory: async () => { closed++ } } }) })
  Object.assign(globalThis.document, { querySelector: () => null, elementFromPoint: () => null })
})
afterEach(() => mock.timers.reset())

// The surface drawn once, and the wheel over it: `at` marks where a card took the event first.
function over<P extends object>(surface: FunctionComponent<P>, props: P): (deltaX: number, taken?: boolean) => void {
  effects = []; renderToStaticMarkup(createElement(surface, props))
  const element = new EventTarget(), swipes = effects.filter(({ deps }) => deps?.length === 1 && deps[0] !== null && typeof deps[0] === 'object' && 'current' in deps[0])
  for (const { run, deps } of swipes) { (deps![0] as { current: unknown }).current = element; run() }
  return (deltaX, taken = false) => {
    for (let index = 0; index < 10; index++) {
      const event = Object.assign(new Event('wheel', { cancelable: true }), { deltaX, deltaY: 0, deltaMode: 0, clientX: 5, clientY: 5 })
      if (taken) event.preventDefault()
      element.dispatchEvent(event)
    }
    mock.timers.tick(400)
  }
}

test('#639 fingers right over a channel close it; fingers left and a swipe a card took do not', () => {
  controller.openChannel('ch'); const swipe = over(ChannelSection, { accountUid: 'me', channelId: 'ch', oneColumn: false, leftmost: false })
  swipe(12); assert.equal(ui().channelId, 'ch'); swipe(-12, true); assert.equal(ui().channelId, 'ch')
  swipe(-12); assert.equal(ui().channelId, null)
})

test('#639 the information, the comments and the inquiry\'s person close, the channel staying', () => {
  for (const right of ['info', 'comments'] as const) {
    controller.openChannel('ch'); if (right === 'comments') openComments('ch', 'p'); else controller.setRight(right)
    assert.equal(ui().right, right); over(ChannelSidePanel, { accountUid: 'me', channelId: 'ch', right })(-12)
    assert.deepEqual([ui().right, ui().channelId], [null, 'ch'], right)
  }
  controller.setRight('info'); over(InquiryPeerPanel, { accountUid: 'me', inquiryId: 'ch_x' })(-12); assert.equal(ui().right, null)
})

test('#639 an inquiry goes back to the list it was opened from, and the list closes', () => {
  controller.openChannel('ch'); controller.openChannelInquiry('ch', null); controller.setInquiryThread('ch_x')
  over(ChannelInquiryPanel, { accountUid: 'me', channelId: 'ch', thread: 'ch_x', fromList: true })(-12)
  assert.deepEqual([ui().inquiry?.thread, ui().right], [null, 'inquiry'])
  over(ChannelInquiryPanel, { accountUid: 'me', channelId: 'ch', thread: null, fromList: true })(-12); assert.deepEqual([ui().inquiry, ui().right, ui().channelId], [null, null, 'ch'])
  controller.openInquiryRoom('ch', 'ch_x'); over(ChannelInquiryPanel, { accountUid: 'me', channelId: 'ch', thread: 'ch_x', fromList: false })(-12); assert.equal(ui().inquiry, null)
})

test('#639 the channels tab: a search, a category, the exploring, then the chats', () => {
  controller.showChannels(); controller.setChannelExplore(true); controller.setQuery('운동'); const swipe = over(ChannelsWidget, { accountUid: 'me' })
  swipe(-12); assert.deepEqual([ui().dialogsQuery, ui().channelExplore, ui().section], ['', false, 'channels'])
  controller.setChannelExplore(true); store({ channelHome: { category: { id: 'x', status: 'ready', channels: [] } } }); swipe(-12); assert.deepEqual([closed, ui().channelExplore], [1, true])
  store({ channelHome: { category: null } }); swipe(-12); assert.deepEqual([ui().channelExplore, ui().section], [false, 'channels'])
  swipe(-12); assert.equal(ui().section, 'chats')
})

test('#639 a post\'s pictures turn first; only a swipe that begins at the first one is the screen\'s', () => {
  const swipe = new feed.FeedSwipe(), push = (deltaX: number, deltaY: number, at: number, first: boolean) => swipe.push({ deltaX, deltaY, deltaMode: 0, timeStamp: at }, first)
  assert.deepEqual([push(0, 0, 0, true), push(-12, 0, 10, true), push(-200, 0, 20, true)], [null, null, null], 'at the first picture, fingers right')
  assert.deepEqual([push(-60, 0, 1000, false), push(-60, 0, 1010, false), push(-200, 0, 1020, true), push(-30, 0, 1030, true)], [0, -1, 0, 0], 'the swipe that turned to it is still the card\'s')
  assert.equal(push(-12, 0, 2000, true), null, 'the next one is not')
  assert.deepEqual([push(60, 0, 3000, true), push(60, 0, 3010, true)], [0, 1]); assert.equal(push(3, 90, 4000, false), null, 'the list scrolls')
})
