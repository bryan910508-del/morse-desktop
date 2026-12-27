import assert from 'node:assert/strict'
import { test } from 'node:test'
import './b384-dom-stub'
import { mounted, settle, type Drawn } from './mounted'

const world = globalThis as unknown as { document: Record<string, unknown>; window: Record<string, unknown> }
const load = async () => {
  const [{ desktop }, { controller }] = await Promise.all([import('../../src/renderer/src/app/store'), import('../../src/renderer/src/app/ui')])
  const listeners = desktop as unknown as { current: unknown; listeners?: Set<() => void> }
  return { controller, show: (snapshot: unknown): void => { listeners.current = snapshot; for (const listener of [...listeners.listeners ?? []]) listener() } }
}

// The user's eyes (iOS 12-25 19:40): with the reply being written, a press on the picture went on to the next story. The phones' press only puts the keyboard
// away (StoryViewerUi.kt:594), and what was written belongs to its story: tdesktop empties the field for another (media_stories_reply.cpp:877-881); here it waits.
test('words being written for a story stay with it: another story has its own field, and coming back brings them', async () => {
  const { controller, show } = await load()
  const { showStoryViewer } = await import('../../src/renderer/src/stories/story-viewer')
  const item = (id: string) => ({ id, version: 'v', mediaType: 'image', audio: 'none', hasThumbnail: true, caption: '', createdAt: 1, privacy: 'contacts' })
  const morse: Record<string, unknown> = { openPeerStories: async (_uid: string, request: { id: string; ownerId: string }) => ({ requestId: request.id, outcome: 'ready', readUpTo: null, rows: [item(`${request.ownerId}-a`), item(`${request.ownerId}-b`)], message: '' }) }
  world.window.morse = new Proxy(morse, { get: (target, key) => target[key as string] ?? (() => Promise.resolve(null)) })
  show({ revision: 3, activeAccountUid: 'writer', dialogs: [], openDialogs: [], pendingDirects: [], accounts: [], preferences: {}, contacts: { items: [{ uid: 'q1', displayName: '하나' }, { uid: 'q2', displayName: '둘' }] } })
  const layers: ((close: () => void) => unknown)[] = [], holder = controller as unknown as { showLayer: unknown }, kept = { ...holder }
  holder.showLayer = (render: (close: () => void) => unknown) => { layers.push(render); return 'x' }
  const open = async () => { showStoryViewer('writer', ['q1', 'q2'], 0); const shown = mounted(layers.at(-1)!(() => {})); await settle(); return shown }
  const box = (shown: { all: Drawn[] }): Drawn => shown.all.find(each => each.props.className === 'story-reply-field')!
  const type = (shown: { all: Drawn[] }, value: string): void => (box(shown).props.onChange as (event: unknown) => void)({ target: { value } })
  try {
    const shown = await open(); type(shown, '첫째에게')
    shown.press('다음 스토리'); await settle(); assert.equal(box(shown).props.value, '', 'the next story of the same person')
    type(shown, '둘째에게'); shown.press('다음 스토리'); await settle(); assert.equal(box(shown).props.value, '', 'the next person')
    shown.press('이전 스토리'); await settle(); shown.press('다음 스토리'); await settle(); assert.equal(box(shown).props.value, '둘째에게')
    shown.press('이전 스토리'); await settle(); assert.equal(box(shown).props.value, '첫째에게')
    shown.end(); const again = await open(); assert.equal(box(again).props.value, '첫째에게', 'the viewer closed over them')
    type(again, ''); again.end(); const none = await open(); assert.equal(box(none).props.value, '', 'wiped out, they are gone'); none.end()
  } finally { Object.assign(holder, kept) }
})

test('a press on the picture while a reply is written only leaves the field; the next one goes on', async () => {
  await load()
  const { StoryTaps } = await import('../../src/renderer/src/stories/story-taps')
  let steps = 0, left = 0; const field = { blur: () => { left++; world.document.activeElement = null } }
  const taps = mounted({ type: StoryTaps, props: { previous: () => { steps-- }, next: () => { steps++ }, onHeld: () => {}, field: { current: field } } })
  const on = (at: number): void => { const zone = taps.find('다음').props as Record<string, (event: unknown) => void>
    zone.onPointerDown!({ button: 0, timeStamp: at, pointerId: 1, currentTarget: {} }); zone.onPointerUp!({ timeStamp: at + 80 }) }
  try {
    world.document.activeElement = field; on(1000); assert.deepEqual([steps, left], [0, 1])
    on(2000); assert.deepEqual([steps, left], [1, 1])
  } finally { taps.end(); world.document.activeElement = null }
})

// Here (0.241.64) the words stand in the field until they are sent; the arrows go on meanwhile.
test('words on their way are not kept when the person goes on, and come back to their own story when they could not be sent', async () => {
  const { controller, show } = await load()
  const { showStoryViewer } = await import('../../src/renderer/src/stories/story-viewer')
  const { forgetUnsentReplies } = await import('../../src/renderer/src/stories/story-reply-unsent')
  const item = (id: string) => ({ id, version: 'v', mediaType: 'image', audio: 'none', hasThumbnail: true, caption: '', createdAt: 1, privacy: 'contacts' })
  let fail: (error: Error) => void = () => {}
  const morse: Record<string, unknown> = { openPeerStories: async (_uid: string, request: { id: string; ownerId: string }) => ({ requestId: request.id, outcome: 'ready', readUpTo: null, rows: [item(`${request.ownerId}-a`), item(`${request.ownerId}-b`)], message: '' }),
    prepareStoryReplyDraft: () => new Promise((_resolve, reject) => { fail = reject }) }
  world.window.morse = new Proxy(morse, { get: (target, key) => target[key as string] ?? (() => Promise.resolve(null)) })
  show({ revision: 3, activeAccountUid: 'sender', storyReplyDraft: { status: 'ready', busy: false, pending: null }, dialogs: [], openDialogs: [], pendingDirects: [], accounts: [], preferences: {}, contacts: { items: [{ uid: 'q1', displayName: '하나' }] } })
  const layers: ((close: () => void) => unknown)[] = [], holder = controller as unknown as { showLayer: unknown; toast: unknown }, kept = { ...holder }
  holder.showLayer = (render: (close: () => void) => unknown) => { layers.push(render); return 'x' }; holder.toast = () => {}
  const open = async () => { showStoryViewer('sender', ['q1'], 0); const shown = mounted(layers.at(-1)!(() => {})); await settle(); return shown }
  const box = (shown: { all: Drawn[] }): Drawn => shown.all.find(each => each.props.className === 'story-reply-field')!
  const type = (shown: { all: Drawn[] }, value: string): void => (box(shown).props.onChange as (event: unknown) => void)({ target: { value } })
  try {
    const shown = await open(); type(shown, '잘 봤어요'); shown.press('답장 보내기'); await settle()
    shown.press('다음 스토리'); await settle(); assert.equal(box(shown).props.value, '')
    shown.press('이전 스토리'); await settle(); assert.equal(box(shown).props.value, '', 'on their way: not there to be sent twice')
    shown.press('다음 스토리'); await settle(); fail(new Error('no answer')); await settle(); assert.equal(box(shown).props.value, '', 'the other story stays empty')
    shown.press('이전 스토리'); await settle(); assert.equal(box(shown).props.value, '잘 봤어요', 'not sent: back at its own story')
    shown.press('답장 보내기'); await settle(); fail(new Error('no answer')); await settle(); assert.equal(box(shown).props.value, '잘 봤어요', 'not gone on: they stay')
    shown.press('답장 보내기'); await settle(); shown.end(); fail(new Error('no answer')); await settle()
    const again = await open(); assert.equal(box(again).props.value, '잘 봤어요', 'closed meanwhile'); again.end()
    forgetUnsentReplies('sender'); const none = await open(); assert.equal(box(none).props.value, '', 'an account that left takes them along'); none.end()
  } finally { Object.assign(holder, kept) }
})
