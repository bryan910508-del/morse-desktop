import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Metadata } from '@grpc/grpc-js'
import { mounted, settle, type Drawn } from './mounted'
import type { ChannelAccessSettings } from '../../src/shared/channel-access-edit'
import { channelCreationPrepare, channelCreationRequest } from '../../src/shared/channel-creation'
import { observeChannelCreation } from '../../src/main/accounts/channel-creation-observation'
import { writeChannelAccess } from '../../src/main/network/channel-access-write'
import { writeChannelCreation } from '../../src/main/network/channel-creation-write'
import { documents, documentVersion } from '../../src/main/network/firestore-values'

// #1215 (contracts/1215-channel-manage.md, user 12-28): at once or once the owner says yes — where a channel is made, where it is changed, and for one link.
const put = (name: string, value: unknown): void => { Object.defineProperty(globalThis, name, { value, configurable: true, writable: true }) }
const page = new EventTarget() as EventTarget & Record<string, unknown>
put('window', page); put('document', Object.assign(new EventTarget(), { documentElement: { style: {} }, hidden: false, hasFocus: () => true })); put('navigator', { language: 'ko', platform: 'MacIntel', userAgent: '' })
put('localStorage', { getItem: () => null, setItem() {}, removeItem() {} }); put('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} })); page.matchMedia = globalThis.matchMedia
const uuid = '11111111-1111-4111-8111-111111111111', base: ChannelAccessSettings = { type: 'private', joinPolicy: 'open', chatMode: 'broadcast', historyVisible: true, category: null }
type Write = { update: { fields: Record<string, { stringValue?: string }> }; updateTransforms?: { fieldPath: string; setToServerValue: string }[]; updateMask: { fieldPaths: string[] } }
const client = (sent: Write[], transformed = false) => ({ commit(request: { writes: Write[] }, _auth: unknown, _options: unknown, done: (error: null, answer: object) => void) { sent.push(request.writes[0]!)
  const at = { seconds: '11', nanos: 0 }; queueMicrotask(() => done(null, { writeResults: [{ updateTime: at, ...(transformed ? { transformResults: [{ timestampValue: at }] } : {}) }], commitTime: at })); return { cancel() {} } } }) as never

test('a changed way is written with the server\'s time, which the links sent before follow; any other change leaves that time alone', async () => {
  const sent: Write[] = [], doc = { name: `${documents}/channels/c1`, updateTime: { seconds: '10', nanos: 5 }, fields: { ownerId: { stringValue: 'me' } } } as never
  const save = (settings: ChannelAccessSettings, next: ChannelAccessSettings) => writeChannelAccess(client(sent), new Metadata(), 'me', { id: uuid, channelId: 'c1', version: documentVersion(doc), title: '내 채널', mode: 'edit', settings, next }, doc, new AbortController().signal)
  await save(base, { ...base, joinPolicy: 'approval' }); await save({ ...base, joinPolicy: 'approval' }, base); await save({ ...base, joinPolicy: 'subscribers' }, { ...base, joinPolicy: 'subscribers', chatMode: 'discussion' })
  const time = [{ fieldPath: 'joinPolicyAt', setToServerValue: 'REQUEST_TIME' }]; assert.deepEqual(sent.map(one => one.updateTransforms), [time, time, undefined])
  assert.deepEqual(sent.map(one => one.update.fields.joinPolicy!.stringValue), ['approval', 'open', 'subscribers']); assert.ok(sent.every(one => !one.updateMask.fieldPaths.includes('joinPolicyAt')))
})
test('a channel is made with the way chosen; without one its record reads as it always did', async () => {
  const owner = { ownerId: 'me', profileVersion: '1:0', ownerInfo: { userId: 'me1', displayName: '나', photoURL: '', publicKey: '' } }, plain = { id: uuid, name: '채널', description: '' }, asks = { ...plain, joinPolicy: 'approval' as const }
  assert.deepEqual(channelCreationPrepare(plain), plain); assert.deepEqual(channelCreationPrepare(asks), asks); for (const odd of ['open', 'subscribers', true, null]) assert.throws(() => channelCreationPrepare({ ...plain, joinPolicy: odd }))
  assert.equal('joinPolicy' in channelCreationRequest({ ...plain, ...owner }), false); assert.equal(channelCreationRequest(JSON.parse(JSON.stringify({ ...asks, ...owner }))).joinPolicy, 'approval')
  for (const [input, policy] of [[plain, 'open'], [asks, 'approval']] as const) {
    const sent: Write[] = [], request = channelCreationRequest({ ...input, ...owner }); await writeChannelCreation(client(sent, true), new Metadata(), 'me', request, new AbortController().signal)
    const fields = sent[0]!.update.fields; assert.equal(fields.joinPolicy!.stringValue, policy)
    const at = { seconds: '11', nanos: 0 }; assert.equal(observeChannelCreation(request, { name: `${documents}/channels/${uuid}`, updateTime: at, fields: { ...fields, createdAt: { timestampValue: at } } } as never).outcome, 'matching')
  }
})
const bridge = (own: Record<string, unknown>): void => { page.morse = new Proxy({ language: 'ko', onEvent: () => () => {}, ...own }, { get: (all, name) => name in all ? all[name as keyof typeof all] : () => new Promise(() => {}) }) }
const layer = async (open: () => void) => { const { controller } = await import('../../src/renderer/src/app/ui'); let box: unknown; const show = controller.showLayer; controller.showLayer = render => { box = render(() => {}); return 'x' }; try { open() } finally { controller.showLayer = show } return mounted(box) }
type Way = { asks: boolean; onChange(asks: boolean): void }
const way = (box: ReturnType<typeof mounted>): Way | undefined => box.all.find((each: Drawn) => typeof each.type === 'function' && each.type.name === 'JoinWay')?.props as Way | undefined

test('a link: off, it is made at once; on, the channel\'s own way stands chosen and nothing is made before the press; not known, none is made', async () => {
  const { showChannelInviteBox } = await import('../../src/renderer/src/channels/channel-invite-box'), made: unknown[] = []; let on: boolean | 'fails' = false
  bridge({ channelInviteApproval: async () => { if (on === 'fails') throw new Error('초대 링크를 만들지 못했습니다.'); return on }, makeChannelInvite: async (_uid: string, request: unknown) => { made.push(request); return 'https://x/channel/c1?invite=Ab3dEf' } })
  put('document', Object.assign(new EventTarget(), { documentElement: { style: {} }, hidden: false, hasFocus: () => true, body: { append() {} }, createElement: () => ({ style: {}, setAttribute() {}, select() {}, remove() {} }), execCommand: () => true })); put('HTMLElement', class {})
  const open = (asks: boolean) => layer(() => showChannelInviteBox('me', { id: 'c1', name: '채널', photo: null, asks }))
  const off = await open(true); await settle(); assert.equal(way(off), undefined); assert.deepEqual(made, [{ channelId: 'c1', asksOwner: false }]); assert.match(off.text, /invite=Ab3dEf/); off.end()
  on = true; const asking = await open(true); await settle(); assert.equal(way(asking)!.asks, true); assert.equal(made.length, 1)
  asking.press('링크 만들기'); await settle(); assert.deepEqual(made[1], { channelId: 'c1', asksOwner: true }); assert.match(asking.text, /내가 승인해야 구독돼요/); asking.end()
  const plain = await open(false); await settle(); assert.equal(way(plain)!.asks, false); way(plain)!.onChange(true); way(plain)!.onChange(false); plain.press('링크 만들기'); await settle(); assert.deepEqual(made[2], { channelId: 'c1', asksOwner: false }); plain.end()
  on = 'fails'; const dark = await open(true); await settle(); assert.equal(made.length, 3); assert.match(dark.text, /만들지 못했/); assert.equal(way(dark), undefined)
  on = true; dark.press('링크 만들기'); await settle(); assert.equal(way(dark)!.asks, true, 'asked again, it is chosen first'); assert.equal(made.length, 3); dark.end()
})
test('the channel\'s settings: two ways with the switch, three as before without it; an old «구독자만» shows as at once and stays as written until changed', async () => {
  const [{ showChannelAccessBox }, { desktop }] = await Promise.all([import('../../src/renderer/src/channels/channel-access-box'), import('../../src/renderer/src/app/store')]), asked: ChannelAccessSettings[] = []; let on = true
  bridge({ channelInviteApproval: async () => on, discussionSizeOn: async () => false, memberLimits: async () => ({ groupMembersMax: 100, discussionMembersMax: 1000 }), prepareChannelAccess: async (_uid: string, request: { next: ChannelAccessSettings }) => { asked.push(request.next) } })
  const open = (settings: ChannelAccessSettings) => { const channel = { id: 'c1', status: 'ready', owned: true, version: '10:5', name: '내 채널', editableAccess: settings, discussion: null }
    Object.assign(desktop, { current: { revision: 1, accounts: [], accountStates: [], platform: 'macOS', dialogs: [], channels: { status: 'ready', items: [channel] }, channelAccess: { status: 'ready', busy: false, canContinue: false, pending: null, message: '' } } })
    return layer(() => showChannelAccessBox('me', channel as never)) }
  const names = (box: ReturnType<typeof mounted>): unknown[] => box.all.filter(each => typeof each.type === 'function' && 'name' in each.props).map(each => each.props.name)
  const old = await open({ ...base, joinPolicy: 'subscribers' }); await settle(); assert.equal(way(old)!.asks, false); 
  // True only from the server of 1-01 on, which this version comes before.
  assert.doesNotMatch(old.text, /이미 보낸/); assert.equal(old.find('저장').props.disabled, true)
  way(old)!.onChange(true); assert.equal(old.find('저장').props.disabled, false); way(old)!.onChange(false); assert.equal(old.find('저장').props.disabled, true, 'back to what is written'); way(old)!.onChange(true); old.press('저장'); await settle(); assert.equal(asked[0]!.joinPolicy, 'approval'); old.end()
  const back = await open({ ...base, joinPolicy: 'approval' }); await settle(); assert.equal(way(back)!.asks, true); way(back)!.onChange(false); back.press('저장'); await settle(); assert.equal(asked[1]!.joinPolicy, 'open'); back.end()
  on = false; const before = await open(base); await settle(); assert.equal(way(before), undefined); assert.ok(names(before).includes('access-join')); assert.doesNotMatch(before.text, /이미 보낸/); before.end()
})
test('a new channel: the two stand only with the switch, and «바로 구독» goes as it always did', async () => {
  const words = await import('../../src/renderer/src/boxes/channel-create-box'), sent: Record<string, unknown>[] = []; let on = true
  bridge({ channelInviteApproval: async () => on, makeChannel: (_uid: string, request: Record<string, unknown>) => { sent.push(request); return new Promise(() => {}) } })
  const run = async (asks: boolean | null): Promise<void> => {
    let box = await layer(() => words.showChannelCreateBox('me')); const inner = box.all.find(each => typeof each.type === 'function' && each.type.name === 'ChannelCreateBox'); if (inner) box = mounted(inner); await settle()
    if (asks === null) assert.equal(way(box), undefined); else { assert.equal(way(box)!.asks, false); if (asks) way(box)!.onChange(true) }
    ;(box.all.find(each => each.props.label === '채널 이름')!.props.onChange as (value: string) => void)('새 채널'); box.press('만들기'); await settle(); box.end()
  }
  await run(true); await run(false); on = false; await run(null); assert.deepEqual(sent.map(one => one.joinPolicy), ['approval', undefined, undefined])
})
