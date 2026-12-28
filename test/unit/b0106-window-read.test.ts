import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import './b384-dom-stub'
import { mounted, settle, type Drawn } from './mounted'
import * as entry from '../../src/shared/unread-entry'
import { inCategory, type ForumState } from '../../src/shared/forum'
import type { ChatMessage } from '../../src/shared/model'

// What a reading of the window's half of 0.241.65 found (12-25): seven things the carried work had brought with it.
const put = (name: string, value: unknown): void => { Object.defineProperty(globalThis, name, { value, configurable: true, writable: true }) }
const world = globalThis as unknown as { document: Record<string, unknown>; window: Record<string, unknown>; morse: unknown }
const load = async () => {
  const [{ desktop }, { controller, ui }] = await Promise.all([import('../../src/renderer/src/app/store'), import('../../src/renderer/src/app/ui')])
  const listeners = desktop as unknown as { current: unknown; listeners?: Set<() => void> }
  return { desktop, controller, ui, show: (snapshot: unknown): void => { listeners.current = snapshot; for (const listener of [...listeners.listeners ?? []]) listener() } }
}

const forum: ForumState = { categories: [{ id: 'general', name: '일반', sortOrder: 0, isGeneral: true }, { id: 'a', name: 'A', sortOrder: 1, isGeneral: false }, { id: 'b', name: 'B', sortOrder: 2, isGeneral: false }], generalId: 'general' }
const message = (id: string, seconds: number, categoryId?: string): ChatMessage => ({ id, senderId: 'peer', kind: 'text', text: id, readEligible: true, position: { id, seconds, nanoseconds: 0 }, ...(categoryId ? { categoryId } : {}) }) as unknown as ChatMessage

test('a room with a topic chosen opens at that topic\'s own first unread, or at its end', () => {
  const page = [message('m1', 1, 'a'), message('m2', 2, 'b'), message('m3', 3), message('m4', 4, 'a'), message('m5', 5, 'b')]
  const at = (id: string, topic: string): string | null => entry.entryInTopic(page, id, each => inCategory(each, forum, topic))
  assert.equal(at('m2', 'b'), 'm2', 'its own')
  assert.equal(at('m2', 'a'), 'm4', 'the first of A after what B has')
  assert.equal(at('m5', 'a'), null, 'nothing new in A: its end')
  assert.equal(at('gone', 'a'), 'gone', 'a message this page does not hold is not decided here')
  assert.equal(entry.entryInTopic(page, 'm2', each => inCategory(each, forum, 'a'), each => each.id === 'm5'), null, 'only what counts as unread')
})

test('opening a room never changes the topic chosen; only going to one message does', () => {
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(widget, /else if \('align' in target && target\.align === 'center' && turnToTopicOf\(target\.key\)\) return/)
  assert.equal(widget.match(/[^.]\bopenAt\((?!null\))[^)]*?, next\.messages\)/g)?.length, 4, 'every place a room opens at is looked for in the topic')
  assert.equal(widget.match(/standAtRead\(next\.focusMessageId!?, next\.messages\)/g)?.length, 2)
})

test('Escape from the list closes a chat that has no message field, and gives the field the caret where there is one', async () => {
  const { controller, ui, show } = await load()
  const [{ MainWindow }, { dispatchShortcut }] = await Promise.all([import('../../src/renderer/src/window/main-window'), import('../../src/renderer/src/app/shortcuts')])
  put('innerWidth', 1400); world.window.innerWidth = 1400
  let field = false
  world.document.activeElement = { closest: (query: string) => query === '.dialogs' ? {} : null }
  world.document.querySelector = (query: string) => query.includes('data-composer') && field ? {} : null
  world.document.querySelectorAll = () => []
  show({ revision: 1, activeAccountUid: 'me', dialogs: [{ id: 'c1', kind: 'direct', title: '알림', participantUids: ['me', 'peer'], readPositions: {}, unreadCount: 0 }], openDialogs: [], pendingDirects: [], dialogStatus: 'loading', connection: 'ready', accounts: [], preferences: {}, appLock: { enabled: false, locked: false } })
  const outer = mounted({ type: MainWindow, props: {} }), session = outer.all.find(each => (each.type as { name?: string }).name === 'SessionWindow')!
  const window = mounted({ type: session.type, props: session.props })
  try {
    controller.openChat('c1')
    field = true; const focus = ui().composerFocus
    assert.equal(dispatchShortcut('back', true), true); assert.equal(ui().chatId, 'c1'); assert.equal(ui().composerFocus, focus + 1, 'to the message field')
    field = false
    assert.equal(dispatchShortcut('back', true), true); assert.equal(ui().chatId, null, 'no field to go to: the chat closes, as before')
  } finally { window.end(); outer.end(); world.document.activeElement = null }
})

test('a notification of the chat on screen gives its message field the caret', async () => {
  const { controller, ui } = await load()
  controller.openChat('c9'); const before = { focus: ui().composerFocus, jump: ui().notificationJump }
  controller.openChatFromNotification('c9')
  assert.deepEqual([ui().composerFocus, ui().notificationJump], [before.focus + 1, before.jump + 1])
  controller.closeChat(true)
})

test('the words of a story reply that failed after the viewer closed come back when the story is opened again', async () => {
  const { controller, show } = await load()
  const { showStoryViewer } = await import('../../src/renderer/src/stories/story-viewer')
  const item = (id: string) => ({ id, version: 'v', mediaType: 'image', audio: 'none', hasThumbnail: true, caption: '', createdAt: 1, privacy: 'contacts' })
  let fail: (error: Error) => void = () => {}
  const morse: Record<string, unknown> = { openPeerStories: async (_uid: string, request: { id: string; ownerId: string }) => ({ requestId: request.id, outcome: 'ready', readUpTo: null, rows: [item(`s-${request.ownerId}`)], message: '' }),
    prepareStoryReplyDraft: () => new Promise((_resolve, reject) => { fail = reject }) }
  world.window.morse = new Proxy(morse, { get: (target, key) => target[key as string] ?? (() => Promise.resolve(null)) })
  const people = [{ uid: 'p1', displayName: '시험' }]
  show({ revision: 2, activeAccountUid: 'me', dialogs: [], openDialogs: [], pendingDirects: [], accounts: [], preferences: {}, contacts: { items: people }, storyReplyDraft: { status: 'ready', busy: false, pending: null, message: '' } })
  const layers: ((close: () => void) => unknown)[] = [], told: string[] = [], holder = controller as unknown as { showLayer: unknown; toast: unknown }, kept = { ...holder }
  holder.showLayer = (render: (close: () => void) => unknown) => { layers.push(render); return 'x' }; holder.toast = (text: string) => { told.push(text) }
  const open = async (account = 'me') => { showStoryViewer(account, ['p1'], 0); const shown = mounted(layers.at(-1)!(() => {})); await settle(); return shown }
  const field = (shown: { all: Drawn[] }): string => shown.all.find(each => each.props.className === 'story-reply-field')!.props.value as string
  const type = (shown: { all: Drawn[] }, value: string): void => (shown.all.find(each => each.props.className === 'story-reply-field')!.props.onChange as (event: unknown) => void)({ target: { value } })
  try {
    const first = await open(); type(first, '잘 봤어요'); first.press('답장 보내기'); await settle(); assert.equal(field(first), '', 'it empties at once')
    first.end(); fail(new Error('no answer')); await settle(); assert.equal(told.length, 1)
    const other = await open('someone-else'); assert.equal(field(other), '', 'not another account\'s'); other.end()
    const again = await open(); assert.equal(field(again), '잘 봤어요'); again.press('답장 보내기'); await settle()
    // Words typed meanwhile stay in the field; the failed ones are not dropped.
    type(again, '하나 더'); fail(new Error('no answer')); await settle(); assert.equal(field(again), '하나 더'); again.end()
    const last = await open(); assert.equal(field(last), '잘 봤어요\n하나 더', 'both: what failed, and what was being written when it closed'); type(last, ''); last.end()
    const none = await open(); assert.equal(field(none), '', 'given back once'); none.end()
  } finally { Object.assign(holder, kept) }
})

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

// The user's eyes: with no line one's own stories were «not there» («지금 올려 둔 스토리가 없습니다.») though they were up — a collection that cannot be read was skipped.
test('one\'s own stories that could not be read are not said to be none', async () => {
  const { controller, show } = await load()
  const { showOwnStoryViewer } = await import('../../src/renderer/src/stories/own-story-viewer')
  let answer: (privacy: string) => Promise<void> = async () => { throw new Error('no line') }
  let revision = 400
  const look = (own: unknown): void => show({ revision: ++revision, activeAccountUid: 'me', dialogs: [], openDialogs: [], pendingDirects: [], accounts: [], preferences: {}, contacts: { status: 'ready', items: [] }, ownStories: own })
  const morse: Record<string, unknown> = { onEvent: () => () => {}, openOwnStories: (_uid: string, request: { requestId: string; privacy: string }) => answer(request.privacy).then(() => look({ requestId: request.requestId, status: 'ready', rows: [], limited: false, page: { number: 1, next: null }, message: '' })) }
  world.window.morse = new Proxy(morse, { get: (target, key) => target[key as string] ?? (() => Promise.resolve(null)) })
  look(null)
  const layers: ((close: () => void) => unknown)[] = [], told: string[] = [], holder = controller as unknown as { showLayer: unknown; toast: unknown }, kept = { ...holder }
  holder.showLayer = (render: (close: () => void) => unknown) => { layers.push(render); return 'x' }; holder.toast = (text: string) => { told.push(text) }
  let closed = 0
  const open = async () => { showOwnStoryViewer('me'); const shown = mounted(layers.at(-1)!(() => { closed++ })); await settle(); return shown }
  try {
    const none = await open(); assert.deepEqual([told, closed], [[], 0], 'both unread'); assert.ok(none.all.some(each => each.props.text === '내 스토리를 불러오지 못했어요.')); none.end()
    answer = async privacy => { if (privacy === 'contacts') throw new Error('no line') }
    const half = await open(); assert.deepEqual([told, closed], [[], 0], 'one of the two unread, the other empty'); half.end()
    answer = async () => {}
    const empty = await open(); assert.deepEqual([told, closed], [['지금 올려 둔 스토리가 없어요.'], 1], 'both read, both empty'); empty.end()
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

test('comments: a list the person scrolled up stays there, and «더 보기» does not jump to the end', async () => {
  const { show } = await load()
  const { CommentsThread } = await import('../../src/renderer/src/channels/channel-comments-panel')
  let selection = ''
  world.window.morse = new Proxy({ openChannelComments: async (_uid: string, request: { selectionId: string }) => { selection = request.selectionId } } as Record<string, unknown>, { get: (target, key) => target[key as string] ?? (() => Promise.resolve(null)) })
  const comment = (n: number) => ({ id: `c${n}`, authorId: 'p', authorName: '시험', text: `${n}`, own: false, channel: false, parent: 'none', parentId: null, position: { id: `c${n}`, seconds: n, nanoseconds: 0 }, revision: 'r', photo: null })
  const look = (count: number): void => show({ revision: 100 + count, activeAccountUid: 'me', dialogs: [], preferences: {}, connection: 'ready', channelOperations: [], channels: { posts: { channelId: 'ch', comments: { selectionId: selection, status: 'ready', more: true, message: '', items: Array.from({ length: count }, (_, n) => comment(n)) } } } })
  look(0)
  const thread = mounted({ type: CommentsThread, props: { accountUid: 'me', channelId: 'ch', requestId: 'r', post: { id: 'post', revision: 'v', commentCount: 3 }, surface: 'channel', copyProtected: false } })
  await settle(); look(3)
  const list = () => thread.all.find(each => String(each.props.className) === 'channel-comments-list')!, box = { scrollTop: 0, scrollHeight: 1000, clientHeight: 200 }
  ;(list().props.ref as { current: unknown }).current = box
  const scrollTo = (top: number): void => { box.scrollTop = top; (list().props.onScroll as (event: unknown) => void)({ currentTarget: box }) }
  const sent = (): void => (thread.all.find(each => typeof each.props.onSent === 'function')!.props.onSent as () => void)()
  try {
    sent(); assert.equal(box.scrollTop, 1000, 'after a send, the end'); box.scrollHeight = 1100; look(4); assert.equal(box.scrollTop, 1100, 'the comment arriving there is followed')
    // Its row had come before the send was answered: nothing is left to follow once the person has gone up to read.
    sent(); scrollTo(900); scrollTo(300); box.scrollHeight = 1200; look(5); assert.equal(box.scrollTop, 300, 'someone else\'s comment does not pull it down')
    scrollTo(1000); thread.press('더 보기'); await settle(); box.scrollHeight = 5000; look(85); assert.equal(box.scrollTop, 1000, 'the next page comes under what is read')
  } finally { thread.end() }
})

test('a closed emoji panel is not drawn again by the letters typed beside it', async () => {
  const { show } = await load()
  const { EntityPanel } = await import('../../src/renderer/src/history/entity-panel')
  show({ revision: 1, activeAccountUid: 'me', preferences: {}, stickers: [], recentStickers: [], stickerPacks: [] })
  const nothing = (): void => {}, props: Record<string, unknown> = { accountUid: 'me', place: { kind: 'chat', chatId: 'c1' }, open: true, onEmoji: nothing, onSticker: nothing, onPackSticker: nothing, onClose: nothing, focusField: nothing }
  let revision = 1
  const panel = mounted({ type: EntityPanel, props }), again = (): void => show({ revision: ++revision, activeAccountUid: 'me', preferences: {}, stickers: [], recentStickers: [], stickerPacks: [] })
  const grid = (): Drawn => panel.all.find(each => (each.type as { name?: string }).name === 'EmojiGrid')!
  try {
    const open = grid(); again(); assert.notEqual(grid(), open, 'open, it follows')
    props.open = false; again(); const closed = grid(); props.onEmoji = () => {}; again(); assert.equal(grid(), closed, 'closed, the very same')
    props.open = true; again(); assert.notEqual(grid(), closed, 'opened again, it is the present one')
  } finally { panel.end() }
})

test('a recording held in an inquiry room beside its channel is asked about before the column turns to something else', async () => {
  const { controller, ui } = await load(), { guardLeaving } = await import('../../src/renderer/src/app/ui')
  let asked = 0, answer = false
  controller.openChannel('ch'); controller.openChannelInquiry('ch', 'room'); assert.deepEqual([ui().channelId, ui().right], ['ch', 'inquiry'])
  const free = guardLeaving(() => { asked++; return Promise.resolve(answer) })
  try {
    controller.setRight('info'); await settle(); assert.deepEqual([asked, ui().right], [1, 'inquiry'], 'kept: the room stays')
    controller.openPersonInfo('p1'); await settle(); assert.deepEqual([asked, ui().right], [2, 'inquiry'])
    controller.setRight('inquiry'); await settle(); assert.equal(asked, 2, 'nothing goes away')
    answer = true; controller.setRight('info'); await settle(); assert.deepEqual([asked, ui().right], [3, 'info'], 'thrown away: it turns')
  } finally { free(); controller.closeChat(true) }
  // A chat's recording is not in that column: its panels come and go as before.
  controller.openChat('c1'); const chat = guardLeaving(() => { asked++; return Promise.resolve(false) })
  try { controller.setRight('info'); await settle(); controller.setRight(null); await settle(); assert.equal(asked, 3) } finally { chat(); controller.closeChat(true) }
})

test('at the end of a chosen topic the other topics\' new messages, not shown, are not read', async () => {
  const { useVisibleRead } = await import('../../src/renderer/src/history/visible-read')
  const page = [message('m1', 1, 'a'), message('m2', 2, 'b')], shown = (topic: string | null) => (each: ChatMessage): boolean => inCategory(each, forum, topic)
  assert.equal(entry.unreadHidden(page, shown('a'), () => true), true); assert.equal(entry.unreadHidden(page, shown('a'), each => each.id === 'm1'), false, 'what it hides was read')
  assert.equal(entry.unreadHidden(page, shown(null), () => true), false, '«모두» hides nothing')
  put('cancelAnimationFrame', (id: never) => clearTimeout(id)); put('ResizeObserver', class { observe(): void {} unobserve(): void {} disconnect(): void {} }); world.window.innerHeight = 600
  const asked: string[] = []
  world.window.morse = new Proxy({ markBottomRead: async (_uid: string, chatId: string) => { asked.push(chatId); return true } } as Record<string, unknown>, { get: (target, key) => target[key as string] ?? (() => Promise.resolve(null)) })
  world.document.visibilityState = 'visible'; world.document.hasFocus = () => true
  const element = { clientHeight: 500, scrollHeight: 500, scrollTop: 0, getBoundingClientRect: () => ({ top: 0, bottom: 500, left: 0, right: 500 }), querySelectorAll: () => [], addEventListener() {}, removeEventListener() {} }
  const room = (chatId: string, hiddenUnread: boolean) => mounted({ type: () => { useVisibleRead({ current: element } as never, { accountUid: 'me', chatId, history: { revision: 1, messages: page, before: null, hasMore: false, status: 'ready', message: '', newerAvailable: false }, enabled: true, serverUnread: 1, hiddenUnread } as never); return null }, props: {} })
  const held = room('topic', true), whole = room('whole', false)
  await new Promise(resolve => setTimeout(resolve, 400)); held.end(); whole.end()
  assert.deepEqual(asked, ['whole'])
  assert.match(readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8'), /serverUnread: dialog\?\.unreadCount \?\? 0, hiddenUnread, reaction/)
})

test('«모든 초안 지우기» takes the open chat\'s reply bar too, so what is written next can be sent', async () => {
  const { AccountSession } = await import('../../src/main/accounts/session')
  const done: string[] = []
  const session = Object.assign(Object.create(AccountSession.prototype), { closed: false, locked: false, selected: { dialog: { summary: { id: 'c1' } } }, delivery: { draftSync: async () => ({ text: '', synced: null, editedAt: null }), clearDrafts: async () => { done.push('store') } },
    cloudDrafts: { clearAll: async (clear: (mark: null) => Promise<unknown>) => { await clear(null); return { cleared: 1, left: 0 } } }, draftReply: { refresh: async (chatId: string) => { done.push(`bar ${chatId}`) } }, events: { cloudDraft: () => { done.push('field') } } }) as InstanceType<typeof AccountSession>
  assert.deepEqual(await session.clearAllDrafts(), { cleared: 1, left: 0 }); assert.deepEqual(done, ['store', 'bar c1'], 'also with no words in the field')
})
