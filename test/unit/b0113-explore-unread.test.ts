import assert from 'node:assert/strict'
import { test } from 'node:test'
import './b384-dom-stub'
import React, { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { desktop } from '../../src/renderer/src/app/store'
import { controller } from '../../src/renderer/src/app/ui'
import { ChannelHome as Tab } from '../../src/renderer/src/channels/channel-home'
import { ChannelHome } from '../../src/main/accounts/channel-home'
import type { ReadCredentials } from '../../src/main/network/firestore-rpc'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'

// The user's eyes (12-25): «채널 탐색» with no line said «이 카테고리에 아직 채널이 없어요» — a list that could not be read is not an empty one.
const external = React.useSyncExternalStore; Object.assign(React, { useSyncExternalStore: (subscribe: never, get: never) => external(subscribe, get, get) })
const channel = (id: string): FirestoreDocument => ({ name: `${documents}/channels/${id}`, fields: { name: { stringValue: id }, ownerId: { stringValue: 'someone' }, createdAt: { timestampValue: { seconds: '1788220800', nanos: 0 } }, isPublic: { booleanValue: true }, subscriberCount: { integerValue: '42' } } }) as unknown as FirestoreDocument
const until = async (done: () => boolean): Promise<void> => { const end = Date.now() + 5000; while (!done()) { if (Date.now() > end) throw new Error('waited too long'); await new Promise(resolve => setTimeout(resolve, 5)) } }

function reading() {
  const credentials: ReadCredentials = { signal: new AbortController().signal, authorize: async () => { throw new Error('no line') } }
  const home = new ChannelHome('me', credentials, { items: () => [], status: () => 'ready', document: () => null }, () => true, () => {})
  const line = { up: false, half: false, asked: 0 }, state = home as unknown as { reader: unknown; job: unknown; categoryJob: unknown; hidden: { ready: unknown; resume: unknown } }
  state.hidden.ready = async () => {}; state.hidden.resume = () => {}
  state.reader = () => ({ close: () => {}, getDocument: async () => null, query: async (_parent: string, query: { orderBy?: { field: { fieldPath: string } }[] }) => {
    line.asked++
    const newest = query.orderBy?.[0]?.field.fieldPath === 'createdAt'
    if (!line.up || (line.half && newest)) throw new Error('no line')
    return [channel(newest ? 'fresh' : 'big')] } })
  const names = () => { const { status, trending, newest } = home.snapshot!.discover; return [status, trending.map(each => each.id), newest.map(each => each.id)] }
  return { home, line, names, still: () => until(() => !state.job && !state.categoryJob) }
}

test('the channels to explore are asked for again when the line is back, though the tab itself was read a moment ago', async () => {
  const { home, line, names, still } = reading()
  home.open(); await still(); assert.deepEqual(names(), ['error', [], []])
  home.refresh(); assert.equal(names()[0], 'loading', 'pressed: it is seen to be asking'); await still(); assert.equal(names()[0], 'error')
  line.up = true; home.resume(); await still(); assert.deepEqual(names(), ['ready', ['big'], ['fresh']])
  const asked = line.asked; home.resume(); await still(); assert.equal(line.asked, asked, 'read: not again within the minute')
})

test('one of the two lists unread: what it had stays, and it is not called read', async () => {
  const { home, line, names, still } = reading()
  line.up = true; home.open(); await still()
  line.half = true; home.refresh(); await still(); assert.deepEqual(names(), ['error', ['big'], ['fresh']])
  line.half = false; line.up = false; home.refresh(); await still(); assert.deepEqual(names(), ['error', ['big'], ['fresh']], 'both unread')
})

test('a category that could not be read is asked for again when the line is back', async () => {
  const { home, line, still } = reading()
  home.open(); await still(); await home.openCategory('music').catch(() => {}); assert.equal(home.snapshot!.category?.status, 'error')
  line.up = true; home.resume(); await still(); assert.equal(home.snapshot!.category?.status, 'ready'); assert.deepEqual(home.snapshot!.category?.channels.map(each => each.id), ['big'])
})

test('the window says the list could not be read, with a way to ask again', () => {
  let revision = 0
  const draw = (status: string, category: unknown = null): string => {
    desktop.replace({ revision: ++revision, activeAccountUid: 'me', dialogs: [], contacts: { items: [] }, preferences: {}, channels: { status: 'ready', items: [], posts: null }, channelOperations: [], channelStories: {},
      channelHome: { status: 'ready', mine: null, subscribed: [], channels: [], posts: [], discover: { status, trending: [], newest: [], promoted: [] }, category } } as never)
    return renderToStaticMarkup(createElement(Tab, { accountUid: 'me', query: '' }))
  }
  controller.setChannelExplore(true)
  try {
    const failed = draw('error'); assert.match(failed, /채널 목록을 불러오지 못했어요\./); assert.match(failed, /다시 시도/); assert.doesNotMatch(failed, /아직 채널이 없어요/)
    assert.match(draw('ready'), /이 카테고리에 아직 채널이 없어요/)
    const category = draw('ready', { id: 'music', status: 'error', channels: [] }); assert.match(category, /채널 목록을 불러오지 못했어요\./); assert.match(category, /다시 시도/)
  } finally { controller.setChannelExplore(false) }
})
