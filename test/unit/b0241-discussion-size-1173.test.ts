import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Metadata } from '@grpc/grpc-js'
import { mounted, settle, type Drawn } from './mounted'
import { discussionSizeOf, discussionSizeRows, typedDiscussionSize } from '../../src/shared/member-limits'
import { channelAccessSettings, type ChannelAccessSettings } from '../../src/shared/channel-access-edit'
import { editableChannelAccess } from '../../src/main/accounts/channel-access'
import { writeChannelAccess } from '../../src/main/network/channel-access-write'
import { documents, documentVersion } from '../../src/main/network/firestore-values'

// #1173 (contracts/1173-discussion-size.md): the owner says how many people the channel's discussion may hold.
const put = (name: string, value: unknown): void => { Object.defineProperty(globalThis, name, { value, configurable: true, writable: true }) }
const page = new EventTarget() as EventTarget & Record<string, unknown>
put('window', page); put('document', Object.assign(new EventTarget(), { documentElement: { style: {} }, hidden: false, hasFocus: () => true })); put('navigator', { language: 'ko', platform: 'MacIntel', userAgent: '' })
put('localStorage', { getItem: () => null, setItem() {}, removeItem() {} }); put('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} })); page.matchMedia = globalThis.matchMedia
const base: ChannelAccessSettings = { type: 'public', joinPolicy: 'open', chatMode: 'discussion', historyVisible: true, category: null }
const channelDoc = (size?: object) => ({ name: `${documents}/channels/c1`, updateTime: { seconds: '10', nanos: 5 }, fields: { ownerId: { stringValue: 'me' }, name: { stringValue: '내 채널' }, type: { stringValue: 'public' }, isPublic: { booleanValue: true },
  joinPolicy: { stringValue: 'open' }, chatMode: { stringValue: 'discussion' }, discussionHistoryVisible: { booleanValue: true }, ...(size ? { discussionMembersMax: size } : {}) } }) as never

test('the rows: none that is the most or above it, a number of one\'s own first, and what is typed is a whole number from 2 to the most', () => {
  assert.deepEqual(discussionSizeRows(null, 1000), [500, 300, 100, 50]); assert.deepEqual(discussionSizeRows(128, 1000), [128, 500, 300, 100, 50]); assert.deepEqual(discussionSizeRows(300, 1000), [500, 300, 100, 50])
  assert.deepEqual(discussionSizeRows(800, 300), [100, 50], 'one above a most that went down is the most itself')
  assert.deepEqual(['2', '999', '1000', '1', '0', '1001', '', '3.5', '-4', '열'].map(text => typedDiscussionSize(text, 1000)), [2, 999, null, undefined, undefined, undefined, undefined, undefined, undefined, undefined])
  assert.deepEqual([2, 200000, 1, 200001, 2.5, '3', null].map(discussionSizeOf), [2, 200000, null, null, null, null, null])
})

test('the channel\'s own number is read, and what the rule does not take is read as none', () => {
  assert.deepEqual(editableChannelAccess(channelDoc({ integerValue: '300' })), { ...base, discussionSize: 300 }); assert.deepEqual(editableChannelAccess(channelDoc()), base)
  for (const odd of [{ integerValue: '1' }, { integerValue: '0' }, { stringValue: '300' }, { doubleValue: 2.5 }]) assert.deepEqual(editableChannelAccess(channelDoc(odd)), base)
  assert.deepEqual(channelAccessSettings({ ...base, discussionSize: 128 }), { ...base, discussionSize: 128 }); assert.deepEqual(channelAccessSettings(base), base, 'a record kept by the version before reads as it did')
  assert.throws(() => channelAccessSettings({ ...base, discussionSize: 1 })); assert.throws(() => channelAccessSettings({ ...base, discussionSize: '300' }))
})

test('saving writes the number only when it changed, and takes the field away for the most', async () => {
  const sent: { update: { fields: Record<string, unknown> }; updateMask: { fieldPaths: string[] } }[] = []
  const client = { commit(request: { writes: typeof sent }, _auth: unknown, _options: unknown, done: (error: null, answer: object) => void) { sent.push(request.writes[0]!); queueMicrotask(() => done(null, { writeResults: [{ updateTime: { seconds: '11', nanos: 0 } }], commitTime: { seconds: '11', nanos: 0 } })); return { cancel() {} } } }
  const save = async (settings: ChannelAccessSettings, next: ChannelAccessSettings, doc: never): Promise<(typeof sent)[number]> => {
    await writeChannelAccess(client as never, new Metadata(), 'me', { id: '11111111-1111-4111-8111-111111111111', channelId: 'c1', version: documentVersion(doc), title: '내 채널', mode: 'edit', settings, next }, doc, new AbortController().signal); return sent.at(-1)!
  }
  const other = await save({ ...base, discussionSize: 300 }, { ...base, joinPolicy: 'approval', discussionSize: 300 }, channelDoc({ integerValue: '300' }))
  assert.equal(other.updateMask.fieldPaths.includes('discussionMembersMax') || 'discussionMembersMax' in other.update.fields, false, 'another setting leaves it alone')
  const set = await save(base, { ...base, discussionSize: 128 }, channelDoc()); assert.ok(set.updateMask.fieldPaths.includes('discussionMembersMax')); assert.deepEqual(set.update.fields.discussionMembersMax, { integerValue: '128' })
  const most = await save({ ...base, discussionSize: 128 }, base, channelDoc({ integerValue: '128' })); assert.ok(most.updateMask.fieldPaths.includes('discussionMembersMax')); assert.equal('discussionMembersMax' in most.update.fields, false)
})

test('the window: the row stands only in a discussion channel, says who is in only when it is known, and a wrong number cannot be saved', async () => {
  const asked: ChannelAccessSettings[] = []; let most: number | null = 1000, on = true
  page.morse = new Proxy({ language: 'ko', onEvent: () => () => {}, discussionSizeOn: async () => on, memberLimits: async () => ({ groupMembersMax: 100, discussionMembersMax: most }), prepareChannelAccess: async (_uid: string, request: { next: ChannelAccessSettings }) => { asked.push(request.next) } },
    { get: (all, name) => name in all ? all[name as keyof typeof all] : () => new Promise(() => {}) })
  const [{ showChannelAccessBox }, { controller }, { desktop }] = await Promise.all([import('../../src/renderer/src/channels/channel-access-box'), import('../../src/renderer/src/app/ui'), import('../../src/renderer/src/app/store')])
  const opened = (settings: ChannelAccessSettings, people: number | null) => {
    const channel = { id: 'c1', status: 'ready', owned: true, version: '10:5', name: '내 채널', editableAccess: settings, discussion: { status: 'known', chatId: 'room' } }
    Object.assign(desktop, { current: { revision: 1, accounts: [], accountStates: [], platform: 'macOS', dialogs: people === null ? [] : [{ id: 'room', participantUids: Array.from({ length: people }, (_, at) => `u${at}`) }],
      channels: { status: 'ready', items: [channel] }, channelAccess: { status: 'ready', busy: false, canContinue: false, pending: null, message: '' } } })
    let box: unknown; const show = controller.showLayer; controller.showLayer = render => { box = render(() => {}); return 'x' }
    try { showChannelAccessBox('me', channel as never) } finally { controller.showLayer = show }
    return mounted(box)
  }
  type Row = { size: number | null; onChange(size: number | null | undefined, typed: string | null): void }
  const row = (box: ReturnType<typeof mounted>): Drawn | undefined => box.all.find(each => typeof each.type === 'function' && each.type.name === 'DiscussionSize')
  const words = (box: ReturnType<typeof mounted>): string => { const part = mounted(row(box)); try { return part.text } finally { part.end() } }

  const notice = opened({ ...base, chatMode: 'broadcast' }, 128); await settle(); assert.equal(row(notice), undefined, 'a notice channel has no such row'); notice.end()
  const known = opened(base, 128); await settle(); assert.match(words(known), /지금 128명이 있어요\./); assert.match(words(known), /1,000명 \(최대\)500명300명100명50명직접 입력/); known.end()
  const unknown = opened(base, null); await settle(); assert.doesNotMatch(words(unknown), /지금 .*명이 있어요/); unknown.end()

  const box = opened(base, 128); await settle(); const choose = (size: number | null | undefined, typed: string | null): void => (row(box)!.props as unknown as Row).onChange(size, typed)
  assert.equal(box.find('저장').props.disabled, true, 'nothing changed')
  choose(undefined, '1'); assert.equal(box.find('저장').props.disabled, true); assert.match(words(box), /2명부터 1,000명까지 정할 수 있어요\./)
  choose(100, null); assert.equal(box.find('저장').props.disabled, false); choose(undefined, ''); assert.equal(box.find('저장').props.disabled, true, 'nothing typed yet: the number chosen before is not saved in its place')
  choose(128, '128'); box.press('저장'); await settle(); assert.deepEqual(asked, [{ ...base, discussionSize: 128 }]); box.end()
  const back = opened({ ...base, discussionSize: 128 }, 128); await settle(); (row(back)!.props as unknown as Row).onChange(null, null); back.press('저장'); await settle(); assert.deepEqual(asked[1], base, 'the most: no number at all'); back.end()
  on = false; const off = opened(base, 128); await settle(); assert.equal(row(off), undefined, 'discussion_size is off'); off.end(); on = true
  most = 300; const small = opened({ ...base, discussionSize: 800 }, null); await settle(); assert.match(words(small), /300명 \(최대\)100명50명직접 입력/); small.end()
})
