import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { AccountSession } from '../../src/main/accounts/session'
import { WiderBlocks } from '../../src/main/accounts/wider-blocks'
import { MorseCallableFailure } from '../../src/main/network/morse-callable'
import type { ForwardSource, InquiryForwardOutcome, InquiryForwardRequest } from '../../src/shared/model'
import { folderTakesKind, type ChatFolder } from '../../src/shared/chat-folders'
import { mounted, settle, type Drawn } from './mounted'

// The new code of 0.241.66 read again with fresh eyes (the review and this session, 12-27).
const put = (name: string, value: unknown): void => { Object.defineProperty(globalThis, name, { value, configurable: true, writable: true }) }
const page = new EventTarget() as EventTarget & Record<string, unknown>
put('window', page); put('document', Object.assign(new EventTarget(), { documentElement: { style: {}, dataset: {} }, hidden: false, hasFocus: () => true, querySelector: () => null, activeElement: null })); put('navigator', { language: 'ko', platform: 'MacIntel', userAgent: '' })
put('localStorage', { getItem: () => null, setItem() {}, removeItem() {} }); put('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} })); page.matchMedia = globalThis.matchMedia
put('CSS', { escape: (text: string) => text })

test('#1063: words whose field has gone are not sent — the chat pressed next only opens with the forward in its field', async () => {
  const sent: string[] = [], drafted: string[] = []
  page.morse = new Proxy({ language: 'ko', onEvent: () => () => {},
    forwardTargets: async () => ['x', 'y'].map(chatId => ({ chatId, title: `방 ${chatId}`, kind: 'group', preview: '' })), inquiryForwardRooms: async () => [], forwardScheduleAvailable: async () => false,
    setForwardDraft: async (_uid: string, chatId: string) => { drafted.push(chatId) },
    ...Object.fromEntries(['forwardText', 'forwardMedia', 'forwardBatch', 'forwardTexts', 'sendForwardDraft'].map(name => [name, async (...given: unknown[]) => { sent.push(`${name} ${JSON.stringify(given)}`) }])) } as Record<string, unknown>,
  { get: (own, name: string) => own[name] ?? (async () => null) })
  const [{ showShareBox }, { controller }, { ShareComment }] = await Promise.all([import('../../src/renderer/src/boxes/share-box'), import('../../src/renderer/src/app/ui'), import('../../src/renderer/src/boxes/share-comment')])
  const show = controller.showLayer, open = controller.openChat, opened: string[] = []
  let box: unknown
  controller.showLayer = ((draw: (close: () => void) => unknown) => { box = draw(() => {}); return 1 }) as typeof show; controller.openChat = (chatId: string) => { opened.push(chatId) }
  try {
    showShareBox('me', [{ id: 'm1', chatId: 'src', kind: 'text', text: '전달할 글', version: '1:0', senderId: 'ann', serverConfirmed: true, reactions: {} } as never])
    const its = mounted(box); await settle()
    const row = (words: string): Drawn => its.all.find(each => each.type === 'button' && String(each.props.className).startsWith('peer-row') && each.props['data-key'] === words)!
    const click = (key: string, meta = false): void => its.batch(() => { (row(key).props.onClick as (event: unknown) => void)({ shiftKey: false, ctrlKey: false, metaKey: meta, preventDefault() {} }) })
    const field = (): Drawn | undefined => its.all.find(each => each.type === ShareComment)
    click('x', true); assert.ok(field(), 'a chat is chosen: there is a field'); (field()!.props.change as (text: string) => void)('비밀스러운 말'); assert.equal(field()!.props.value, '비밀스러운 말')
    click('x'); assert.equal(field(), undefined, 'taken off again: the field is gone')
    click('y'); await settle()
    assert.deepEqual(sent, []); assert.deepEqual(drafted, ['y']); assert.deepEqual(opened, ['y'])
    its.end()
  } finally { controller.showLayer = show; controller.openChat = open }
})

test('a forward an inquiry room never takes leaves no words there; other words are another message', async () => {
  const sent: [string, string][] = []
  const part = { bytes: { byteLength: 60 * 1024 * 1024, fill() {} } }
  const { ChannelInquiries } = await import('../../src/main/accounts/channel-inquiries')
  const deliver = { allowed() {}, source: { getDocument: async () => { throw new Error('read') } }, signal: () => undefined }
  const fake = { closed: false, locked: false, inquiryForward: null, credentials: { signal: new AbortController().signal }, events: { forwardProgress: () => {} },
    forwardContentSource: () => ({ message: { kind: 'text', text: '원본', serverConfirmed: true, readEligible: true, encrypted: false, system: false, version: '1' } }),
    channelInquiries: { deliverForward: async (inquiryId: string, content: { text: string }, _validate: () => void, original: unknown, copyId: (part: number) => string) => { sent.push([content.text, copyId(0)]) } } }
  const request = (comment: string): InquiryForwardRequest => ({ id: 'op-0', source: { chatId: 'c', messageId: 'm', version: '1' } as ForwardSource as never, inquiryIds: ['a_1'], comment })
  const forward = (comment: string): Promise<InquiryForwardOutcome> => AccountSession.prototype.forwardToInquiries.call(fake as never, request(comment))
  await forward('이거 봐'); await forward('이거 봐'); await forward('이것 좀 봐')
  assert.equal(sent[0]![1], sent[2]![1], 'the same words once'); assert.notEqual(sent[0]![1], sent[4]![1], 'other words go by themselves'); assert.equal(sent[1]![1], sent[5]![1], 'the forward itself stays one')
  const { refuseInquiryForward } = await import('../../src/main/accounts/channel-inquiries') as unknown as { refuseInquiryForward?: (media: unknown) => void }
  assert.ok(refuseInquiryForward, 'known before anything goes')
  assert.throws(() => refuseInquiryForward({ kind: 'sticker', parts: [] }), /스티커/); assert.throws(() => refuseInquiryForward({ kind: 'file', parts: [part] }), /50 MB/)
  refuseInquiryForward({ kind: 'image', parts: [{ bytes: { byteLength: 10 } }] })
  await assert.rejects(ChannelInquiries.prototype.deliverForward.call(deliver as never, 'a_1', { kind: 'media', media: { kind: 'sticker', parts: [] } as never }, () => {}, null), /read/)
})

// #1003, what is kept on the device.
const turn = (ms = 5): Promise<void> => new Promise(resolve => setTimeout(resolve, ms))
test('#1003: someone unblocked on another device takes the kept request along; one the server always refuses is not asked for ever', async t => {
  const asked: string[] = [], kept = new Set<string>()
  const answered = new MorseCallableFailure('answered', 'INTERNAL'), away = new MorseCallableFailure('not-sent', 'UNAVAILABLE')
  let answer: Error = away
  // Closed also when a line below fails: one left open asks again for ever.
  const make = (): WiderBlocks => { const made = new WiderBlocks({ store: async <T>(command: { kind: string; uid?: string; waiting?: boolean }) => { if (command.kind === 'wider-blocks-read') return [...kept] as T; if (command.waiting) kept.add(command.uid!); else kept.delete(command.uid!); return null as T },
    widen: async uid => { asked.push(uid); throw answer }, limitedLate: () => {} }, 5); t.after(() => made.close()); return made }
  const queue = make()
  await queue.add('ann'); queue.listed([]); assert.deepEqual([...kept], ['ann'], 'the list from before the block says nothing')
  queue.listed(['ann', 'bob']); assert.deepEqual([...kept], ['ann']); queue.listed(['bob']); assert.deepEqual([...kept], [])
  queue.listed(['ann', 'bob']); queue.retryNow(); await turn(); assert.equal(asked.length, 1, 'blocked again elsewhere: another block'); queue.close()
  answer = answered; asked.length = 0; const other = make(); await other.add('kim')
  for (let press = 0; press < 40; press++) { other.retryNow(); await turn(1) }
  assert.ok(asked.length <= 12, `asked ${asked.length} times`); assert.deepEqual([...kept], ['kim'], 'the next start asks again'); other.close()
  answer = away; asked.length = 0; const third = make(); await third.add('lee'); for (let press = 0; press < 20; press++) { third.retryNow(); await turn(1) }
  assert.ok(asked.length > 15, 'no line is no refusal'); third.close()
})

test('folders: a change that was not saved does not stay on screen without a line; another account sees its own all the while', async () => {
  const folder = (id: string, chatIds: string[], order = 0): ChatFolder => ({ id, name: id, emoji: '', order, chatIds, pinnedChatIds: [], excludeChatIds: [] }) as unknown as ChatFolder
  const store = await import('../../src/renderer/src/app/chat-folders'), { controller } = await import('../../src/renderer/src/app/ui'), toast = controller.toast
  const said: string[] = []; controller.toast = ((text: string) => { said.push(text) }) as typeof toast
  let line = true, held: Promise<void> | null = null
  const server: Record<string, ChatFolder[]> = { me: [folder('일', ['a', 'b'])], other: [folder('가족', ['z'])] }
  page.morse = { language: 'ko', onEvent: () => () => {}, chatFolders: async (uid: string) => { if (!line) throw new Error('no line'); return server[uid]! },
    saveChatFolder: async (uid: string, next: ChatFolder) => { await held; if (!line) throw new Error('no line'); server[uid] = server[uid]!.map(item => item.id === next.id ? next : item); return 'done' } }
  const seen = (uid: string): string => { const its = mounted({ type: () => ({ type: 'p', props: { children: store.useChatFolders(uid).map(item => `${item.id}:${item.chatIds.join('')}`).join(' ') } }), props: {} }); const text = its.text; its.end(); return text }
  try {
    await store.loadChatFolders('me'); assert.equal(seen('me'), '일:ab')
    line = false; const refused = store.putChatInFolder('me', server.me![0]!, 'b', false, false)
    assert.equal(seen('me'), '일:a', 'at once'); assert.equal(await refused, false); await settle(); assert.equal(seen('me'), '일:ab', 'as the server has it'); assert.equal(said.length, 1)
    line = true; let go!: () => void; held = new Promise(resolve => { go = resolve })
    const slow = store.putChatInFolder('me', server.me![0]!, 'c', true, false); await store.loadChatFolders('other'); assert.equal(seen('other'), '가족:z', 'not kept waiting')
    go(); assert.equal(await slow, true); await settle(); assert.equal(seen('other'), '가족:z'); assert.equal(seen('me'), '일:abc')
  } finally { controller.toast = toast }
  const mine = { ...folder('일', []), includeContacts: true, includeNonContacts: false } as ChatFolder, ann = { id: 'r', kind: 'direct', participantUids: ['me', 'ann'] } as never
  assert.equal(folderTakesKind(ann, mine, { uid: 'me', contacts: new Set() }), false); assert.equal(folderTakesKind(ann, mine, { uid: 'me', contacts: null }), true, 'not known yet: left out by name too')
})

test('comments written before the post\'s own have come are in the list, and those still wait', () => {
  for (const file of ['channel-comments', 'channel-public-comments']) assert.match(readFileSync(`src/main/accounts/${file}.ts`, 'utf8'), /status === 'ready' \|\| this\.value\.status === 'loading' \? withWaiting\(/)
  const panel = readFileSync('src/renderer/src/channels/channel-comments-panel.tsx', 'utf8')
  assert.match(panel, /const early = snapshot\?\.status === 'loading' && !last\.current \? snapshot\.items : null/); assert.match(panel, /return early && !left\?\.length \? null : left/)
  assert.match(panel, /if \(!waits \|\| commentCountFor\([^)]*\) !== post\.commentCount\) nudgeComments\(/)
})

test('a forward already in the queue: the words written with it still go, once', async () => {
  const queued: unknown[][] = [], cleared: string[] = []
  const fake = { closed: false, locked: false, profile: { uid: 'me' }, reader: {}, forwardPreparation: null, forwardBusy: false, draftSend: null, credentials: { signal: new AbortController().signal },
    forwardDrafts: { get: () => ({ key: 'k', revision: 'r', sourceChatId: 'src', sources: [] }), clear: (chatId: string) => { cleared.push(chatId) } }, forwardDestination: () => true,
    readForwardDraft: async () => [{ message: { id: 'm1', version: '1' } }], forwardCopyStates: async (_reader: unknown, _chatId: string, ids: string[]) => new Map(ids.map(id => [id, 'taken'])),
    delivery: { enqueue: async (...given: unknown[]) => { queued.push([given[0], given[1], given[2], given[5]]) } } }
  await AccountSession.prototype.sendForwardDraft.call(fake as never, 'c1', 'op-1', ['c1'], true, '이거 봐'); assert.deepEqual(queued, [['c1', '이거 봐', 'op-1', true]]); assert.deepEqual(cleared, ['c1'])
  await AccountSession.prototype.sendForwardDraft.call(fake as never, 'c1', 'op-2', ['c1']); assert.equal(queued.length, 1)
})
