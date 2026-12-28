import assert from 'node:assert/strict'
import { test } from 'node:test'
import './b384-dom-stub'
import { mounted, settle } from './mounted'
import { desktop } from '../../src/renderer/src/app/store'
import { controller } from '../../src/renderer/src/app/ui'
import { showStoryViewer } from '../../src/renderer/src/stories/story-viewer'
import { showOwnStoryViewer } from '../../src/renderer/src/stories/own-story-viewer'

// The user's eyes (12-25): one person whose stories could not be opened stopped the row — «다음 스토리» did nothing, and the words stayed
// when the line was back; among the own stories one that could not be opened left its words over every one after it.
let revision = 0
const state = (fields: object): void => desktop.replace({ ...(desktop.value ?? { activeAccountUid: 'me', dialogs: [], contacts: { status: 'ready', items: [] }, preferences: {}, link: 'ready' }), ...fields, revision: ++revision } as never)
const opened = (show: () => void): { view: ReturnType<typeof mounted>; closed(): boolean } => {
  const was = controller.showLayer; let render: ((close: () => void) => unknown) | null = null, closed = false
  controller.showLayer = ((draw: never) => { render = draw; return 'one' }) as never
  try { show() } finally { controller.showLayer = was }
  return { view: mounted(render!(() => { closed = true })), closed: () => closed }
}
const bridge = (answers: Record<string, unknown>): void => { (globalThis as unknown as { window: Record<string, unknown> }).window.morse = new Proxy(answers, { get: (all, key) => all[key as string] ?? (key === 'onEvent' ? () => () => {} : async () => null) }) }
const story = (id: string) => ({ id, version: '1:0', caption: `about ${id}`, mediaType: 'image', audio: 'none', hasThumbnail: false, createdAt: Date.now() - 1000, expiresAt: Date.now() + 1e7, privacy: 'contacts' })

const row = () => {
  const line = { up: false, asked: [] as string[] }
  bridge({ openPeerStories: async (_: string, { id, ownerId }: { id: string; ownerId: string }) => {
    line.asked.push(ownerId)
    if (ownerId === 'first' && !line.up) throw new Error('no line')
    return { id, ownerId, outcome: 'ready', rows: [story(`of ${ownerId}`)], readUpTo: null, observedAt: Date.now(), message: '' } } })
  return line
}

test('a person whose stories cannot be opened is gone past, and is not the end of the row', async () => {
  state({ link: 'ready' }); const line = row(), { view, closed } = opened(() => showStoryViewer('me', ['first', 'second'], 0))
  await settle(); assert.ok(!view.text.includes('about')); view.press('다음 스토리'); await settle()
  assert.deepEqual([line.asked, view.text.includes('about of second'), closed()], [['first', 'second'], true, false]); view.end()
})

test('their stories are asked for again when the line is back, and when it is pressed for', async () => {
  state({ link: 'ready' }); const line = row(), { view } = opened(() => showStoryViewer('me', ['first'], 0)); await settle()
  state({ link: 'connecting' }); await settle(); line.up = true; state({ link: 'ready' }); await settle()
  assert.deepEqual([line.asked, view.text.includes('about of first')], [['first', 'first'], true]); view.end()
  const other = row(), two = opened(() => showStoryViewer('me', ['first'], 0)); await settle(); other.up = true
  const words = two.view.all.find(each => typeof each.props.onRetry === 'function'); assert.ok(words, 'a way to ask again'); (words.props.onRetry as () => void)(); await settle()
  assert.ok(two.view.text.includes('about of first')); two.view.end()
})

test('an own story that could not be opened does not leave its words over the next one', async () => {
  const own = (id: string) => ({ ...story(id), preview: '', created: { seconds: id === 'a' ? '1788220800' : '1788220900', nanos: 0 }, caption: undefined }), bad = new Set(['a'])
  bridge({ openOwnStories: async (_: string, { requestId, privacy }: { requestId: string; privacy: string }) => { state({ ownStories: { requestId, status: 'ready', message: '', limited: false, page: { number: 1, canPrevious: false, next: null }, selected: null,
    rows: privacy === 'contacts' ? [own('a'), own('b')] : [], photo: null, video: null, audio: null } }) },
  selectOwnStory: async (_: string, { storyId }: { storyId: string }) => { if (bad.has(storyId)) throw new Error('no line'); state({ ownStories: { ...desktop.value!.ownStories!, selected: { ...own(storyId), caption: `about ${storyId}` } } }) } })
  state({ link: 'ready' }); const { view } = opened(() => showOwnStoryViewer('me')); await settle()
  const alert = () => view.all.some(each => each.props.role === 'alert' || typeof each.props.onRetry === 'function')
  assert.ok(alert(), 'it says so'); view.press('다음 스토리'); await settle()
  assert.deepEqual([alert(), view.text.includes('about b')], [false, true]); view.press('이전 스토리'); await settle(); assert.ok(alert())
  state({ link: 'connecting' }); await settle(); bad.clear(); state({ link: 'ready' }); await settle(); assert.deepEqual([alert(), view.text.includes('about a')], [false, true], 'asked for again when the line is back'); view.end()
})
