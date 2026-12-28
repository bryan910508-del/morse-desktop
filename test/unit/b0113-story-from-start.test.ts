import assert from 'node:assert/strict'
import { test } from 'node:test'
import { useState } from 'react'
import './b384-dom-stub'
import { mounted, settle, type Mounted } from './mounted'
import { desktop } from '../../src/renderer/src/app/store'
import { controller } from '../../src/renderer/src/app/ui'
import { showStoryViewer, StoryMediaView } from '../../src/renderer/src/stories/story-viewer'
import { showOwnStoryViewer } from '../../src/renderer/src/stories/own-story-viewer'
import { showChannelStoryViewer } from '../../src/renderer/src/channels/channel-stories'

// The user's eyes (12-25; reports/android/2026-12-25-two-phones-35-43.md row 10): going back at the very first story starts it again on both phones and in
// Telegram (media_stories_controller.cpp:1428-1436 subjumpFor → subjumpTo(0)); here the press did nothing.
let revision = 0
const state = (fields: object): void => desktop.replace({ ...(desktop.value ?? { activeAccountUid: 'me', dialogs: [], contacts: { status: 'ready', items: [] }, preferences: {}, link: 'ready' }), ...fields, revision: ++revision } as never)
const opened = (show: () => void): Mounted => {
  const was = controller.showLayer; let render: ((close: () => void) => unknown) | null = null
  controller.showLayer = ((draw: never) => { render = draw; return 'one' }) as never
  try { show() } finally { controller.showLayer = was }
  return mounted(render!(() => {}))
}
const bridge = (answers: Record<string, unknown>): void => { (globalThis as unknown as { window: Record<string, unknown> }).window.morse = new Proxy(answers, { get: (all, key) => all[key as string] ?? (key === 'onEvent' ? () => () => {} : async () => null) }) }
const story = (id: string) => ({ id, version: '1:0', caption: `about ${id}`, mediaType: 'video', audio: 'original', hasThumbnail: false, createdAt: Date.now() - 1000, expiresAt: Date.now() + 1e7, privacy: 'contacts' })
const media = (view: Mounted) => view.all.find(each => typeof each.props.onTime === 'function')!.props as { onTime(at: number): void; replay: number }
const back = (view: Mounted): void => (view.all.find(each => typeof each.props.previous === 'function')!.props.previous as () => void)()
const bars = (view: Mounted): string[] => view.all.filter(each => each.type === 'i').map(each => (each.props.style as { width: string }).width)

test('going back at the first story of the first person starts it again; at a later one it goes back', async () => {
  state({ link: 'ready' }); bridge({ openPeerStories: async (_: string, { id, ownerId }: { id: string; ownerId: string }) => ({ id, ownerId, outcome: 'ready', rows: [story('a'), story('b')], readUpTo: { createdAt: 0, storyId: '' }, observedAt: Date.now(), message: '' }) })
  const view = opened(() => showStoryViewer('me', ['first'], 0)); await settle(); assert.ok(view.text.includes('about a'))
  media(view).onTime(.5); assert.deepEqual(bars(view), ['50%', '0%']); const was = media(view).replay
  back(view); assert.deepEqual([bars(view), media(view).replay === was, view.text.includes('about a')], [['0%', '0%'], false, true])
  view.press('다음 스토리'); media(view).onTime(.5); const later = media(view).replay; back(view); assert.deepEqual([view.text.includes('about a'), media(view).replay === later, bars(view)], [true, true, ['0%', '0%']]); view.end()
})

test('so does the first of the own stories', async () => {
  const own = (id: string) => ({ ...story(id), preview: '', created: { seconds: id === 'a' ? '1788220800' : '1788220900', nanos: 0 }, caption: undefined })
  bridge({ openOwnStories: async (_: string, { requestId, privacy }: { requestId: string; privacy: string }) => { state({ ownStories: { requestId, status: 'ready', message: '', limited: false, page: {
    number: 1, canPrevious: false, next: null }, rows: privacy === 'contacts' ? [own('a'), own('b')] : [], photo: null, video: null, audio: null } }) },
  selectOwnStory: async (_: string, { storyId }: { storyId: string }) => { state({ ownStories: { ...desktop.value!.ownStories!, selected: { ...own(storyId), caption: `about ${storyId}` } } }) } })
  state({ link: 'ready' }); const view = opened(() => showOwnStoryViewer('me')); await settle()
  while (!view.all.some(each => typeof each.props.onTime === 'function')) await settle()
  back(view); await settle(); back(view); await settle(); media(view).onTime(.5); assert.equal(bars(view)[0], '50%'); const was = media(view).replay
  back(view); assert.deepEqual([bars(view)[0], media(view).replay === was], ['0%', false]); view.end()
})

test('so does the first of a channel, unless another channel stands before it', () => {
  bridge({}); state({ link: 'ready', channels: { status: 'ready', items: [] }, channelStories: { one: { unread: true, stories: [{ ...story('a'), viewed: false }, { ...story('b'), viewed: false }] } } })
  const outer = opened(() => showChannelStoryViewer('me', { id: 'one', name: 'One', avatar: null } as never, false, () => {}))
  const inner = outer.all.find(each => typeof each.props.onEnd === 'function')!, view = mounted(inner); media(view).onTime(.5); const was = media(view).replay
  back(view); assert.deepEqual([bars(view)[0], media(view).replay === was], ['0%', false]); view.end()
  let before = 0; const second = mounted({ ...inner, props: { ...inner.props, onStart: () => { before++ } } }), then = media(second).replay
  back(second); assert.deepEqual([before, media(second).replay === then], [1, true]); second.end(); outer.end()
})

test('the film and the sound go to their beginning and play on; a held one stays held', () => {
  const shown = { status: 'ready', url: 'film', audioUrl: 'sound', loaded: 1, total: 1, message: '' }, source = { open: async () => {}, close: () => {}, select: () => shown }
  let again: () => void = () => {}, hold: (held: boolean) => void = () => {}
  const Held = (): unknown => { const [replay, setReplay] = useState(0), [paused, setPaused] = useState(false); again = () => setReplay(value => value + 1); hold = setPaused
    return StoryMediaView({ kind: 'video', source, paused, muted: false, replay, onDuration: () => {}, onTime: () => {}, onEnded: () => {}, onShown: () => {} } as never) }
  const view = mounted({ type: Held, props: {} }), player = () => ({ currentTime: 7, played: 0, async play() { this.played++ }, pause() {} }), film = player(), sound = player()
  const give = (kind: string, value: unknown): void => (view.all.find(each => each.type === kind)!.props.ref as (element: unknown) => void)(value)
  give('video', film); give('audio', sound); again(); assert.deepEqual([film.currentTime, sound.currentTime, film.played, sound.played], [0, 0, 1, 1])
  film.currentTime = 7; hold(true); again(); assert.deepEqual([film.currentTime, film.played], [0, 1]); view.end()
})
