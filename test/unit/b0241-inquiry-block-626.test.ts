// #626 (contracts/626-inquiry-block.md §3 · §4-1…5, §11 ㉦ ㉧): a channel's owner blocks a person who writes to the channel — the channel's own block, written by the
// app itself; the bar in the field's place and the list undo it. Nothing of it shows while the switch is off, nor ever on the side of the person who writes.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { mounted, settle, type Drawn } from './mounted'
import { ChannelInquiries } from '../../src/main/accounts/channel-inquiries'
import { AccountToolsApi } from '../../src/main/api/account-tools'
import { featureOn } from '../../src/main/api/feature-switch'
import type { AccountAuthorization } from '../../src/main/messaging/outbox'
import { FirestoreReader, type ReadCredentials, type WatchEvents } from '../../src/main/network/firestore-rpc'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'
import { inquiryBanEdit, type InquiryBan } from '../../src/shared/inquiry-bans'

const read = (path: string): string => readFileSync(path, 'utf8')
const put = (name: string, value: unknown): void => { Object.defineProperty(globalThis, name, { value, configurable: true, writable: true }) }
const page = new EventTarget() as EventTarget & Record<string, unknown>
put('window', page); put('document', Object.assign(new EventTarget(), { documentElement: { style: {} }, hidden: false, hasFocus: () => true })); put('navigator', { language: 'ko', platform: 'MacIntel', userAgent: '' })
put('localStorage', { getItem: () => null, setItem() {}, removeItem() {} }); put('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} })); page.matchMedia = globalThis.matchMedia
const bridge = (own: Record<string, unknown>): void => { page.morse = new Proxy({ language: 'ko', onEvent: () => () => {}, ...own }, { get: (all, name) => name in all ? all[name as keyof typeof all] : () => new Promise(() => {}) }) }
bridge({})

const credentials: ReadCredentials = { signal: new AbortController().signal, authorize: () => new Promise(() => {}) }
const doc = (name: string, fields: Record<string, unknown>): FirestoreDocument => ({ name, updateTime: { seconds: '1', nanos: 0 }, createTime: { seconds: '1', nanos: 0 }, fields } as unknown as FirestoreDocument)
const words = (value: string) => ({ stringValue: value }), at = (seconds: number) => ({ timestampValue: { seconds: String(seconds), nanos: 0 } })
const bans = `${documents}/channels/c1/inquiryBans`

async function open(owner: boolean, on: boolean) {
  const watches: { names: string[]; events: WatchEvents; stopped: boolean }[] = []; let asked = 0
  const reader = { getDocument: async () => doc(`${documents}/channelInquiries/c1_you`, { channelOwnerId: words(owner ? 'me' : 'boss'), subscriberId: words(owner ? 'you' : 'me'), channelId: words('c1'), channelName: words('채널') }),
    query: async () => [], close: () => {}, watch: (target: { documents?: { documents: string[] } }, _signal: AbortSignal, events: WatchEvents) => { const one = { names: target.documents?.documents ?? [], events, stopped: false }; watches.push(one); return () => { one.stopped = true } } }
  const inquiries = new ChannelInquiries('me', credentials, () => {}, () => ({ authorName: '나', authorPhotoURL: null }), () => true, () => {}, async () => {}, async () => {})
  ;(inquiries as unknown as { reader: unknown }).reader = reader
  inquiries.mayBlock = async () => { asked++; return on }
  const request = { requestId: '3f2504e0-4f89-41d3-9a0c-0305e82c3301', inquiryId: 'c1_you' }
  inquiries.openThread(request); await settle(); await settle()
  const ban = () => watches.filter(one => one.names[0]?.startsWith(bans)), banned = () => inquiries.snapshot!.thread!.banned
  return { inquiries, request, watches, ban, banned, asked: () => asked }
}
test('the owner\'s room follows whether its person is blocked, wherever it was done; until the server has said, nothing is offered', async () => {
  const r = await open(true, true)
  assert.deepEqual(r.ban().map(one => one.names), [[`${bans}/you`]]); assert.equal(r.banned(), undefined)
  r.ban()[0]!.events.snapshot(new Map()); assert.equal(r.banned(), false)
  r.ban()[0]!.events.snapshot(new Map([[`${bans}/you`, doc(`${bans}/you`, {})]])); assert.equal(r.banned(), true)
  r.inquiries.banTold('c1', 'other', false); r.inquiries.banTold('c2', 'you', false); assert.equal(r.banned(), true, 'another person, another channel')
  r.inquiries.banTold('c1', 'you', false); assert.equal(r.banned(), false, 'what was written here shows at once')
  r.inquiries.closeThread(); assert.equal(r.ban()[0]!.stopped, true)
})
test('with the switch off nothing is listened to or offered; the side that writes is never even asked about', async () => {
  const off = await open(true, false); assert.equal(off.asked(), 1); assert.equal(off.ban().length, 0); assert.equal(off.banned(), undefined); off.inquiries.close()
  const writer = await open(false, true); assert.equal(writer.asked(), 0); assert.equal(writer.ban().length, 0); writer.inquiries.banTold('c1', '', true); assert.equal(writer.banned(), undefined); writer.inquiries.close()
  const on = (value: boolean) => ({ booleanValue: value })
  assert.equal(featureOn('inquiry_block_hide', doc('x', { enabled: on(true) }), null), true); assert.equal(featureOn('inquiry_block_hide', null, doc('x', { inquiryBlockHide: on(true) })), true); assert.equal(featureOn('inquiry_block_hide', null, null), false)
})
test('the document has the two fields the rules take, under the server\'s time, and may be written again; letting one write again deletes it', async () => {
  const reader = new FirestoreReader(credentials), sent: unknown[] = []
  ;(reader as unknown as { commitWrites: (writes: unknown[]) => Promise<void> }).commitWrites = async writes => { sent.push(...writes) }
  await reader.setInquiryBan('c1', 'you', true, credentials.signal); await reader.setInquiryBan('c1', 'you', false, credentials.signal); reader.close()
  assert.deepEqual(sent, [{ update: { name: `${bans}/you`, fields: { uid: words('you') } }, updateTransforms: [{ fieldPath: 'at', setToServerValue: 'REQUEST_TIME' }] }, { delete: `${bans}/you` }])
})
test('the list: the last one first, under their public names; an account that is gone is left out; one not read is no empty list', async () => {
  const people: Record<string, FirestoreDocument | null> = { a: doc('a', { displayName: words(' 가 ') }), b: doc('b', { displayName: words('나'), accountDeleted: { booleanValue: true } }), c: null, d: doc('d', { displayName: words('라') }) }
  const reader = { query: async (parent: string, query: { from: { collectionId: string }[] }) => { assert.equal(`${parent}/${query.from[0]!.collectionId}`, bans); return [['a', 10], ['b', 30], ['c', 20], ['d', 40]].map(([uid, when]) => doc(`${bans}/${uid}`, { uid: words(String(uid)), at: at(Number(when)) })) },
    getDocument: async (name: string) => people[name.slice(`${documents}/publicProfiles/`.length)] ?? null, setInquiryBan: async () => { throw new Error('x') } }
  const api = new AccountToolsApi('me', {} as AccountAuthorization, () => true)
  ;(api as unknown as Record<string, unknown>).read = (run: (reader: unknown, signal: AbortSignal) => unknown) => run(reader, credentials.signal)
  assert.deepEqual(await api.inquiryBans('c1'), [{ uid: 'd', name: '라' }, { uid: 'c', name: '' }, { uid: 'a', name: '가' }])
  await assert.rejects(api.setInquiryBan({ channelId: 'c1', uid: 'you', on: true }), { message: '사용자를 차단하지 못했어요.' }); await assert.rejects(api.setInquiryBan({ channelId: 'c1', uid: 'you', on: false }), { message: '차단을 해제하지 못했어요.' })
  await assert.rejects(api.setInquiryBan({ channelId: 'c1', uid: 'me', on: true }))
  reader.query = async () => { throw new Error('x') }; await assert.rejects(api.inquiryBans('c1'), { message: '목록을 불러오지 못했어요.' })
})
test('what goes over the bridge is checked', () => {
  assert.deepEqual(inquiryBanEdit({ channelId: 'c1', uid: 'you', on: false }), { channelId: 'c1', uid: 'you', on: false })
  for (const raw of [null, {}, { channelId: 'c1', uid: 'you' }, { channelId: 'c1', uid: '', on: true }, { channelId: 'a/b', uid: 'you', on: true }, { channelId: 'c1', uid: 'you', on: true, more: 1 }]) assert.throws(() => inquiryBanEdit(raw))
})

const person = { channelId: 'c1', uid: 'you', name: '민수' }
// The window with `blocked` in the account's own list; each question is answered with `yes`.
async function window_(blocked: string[], yes = true, fails = false) {
  const calls: unknown[][] = [], said: string[] = [], asked: string[][] = []
  bridge({ setInquiryBan: async (_uid: string, edit: unknown) => { calls.push(['ban', edit]); if (fails) throw new Error('x') }, setBlockedUser: async (_uid: string, target: { uid: string }, on: boolean) => { calls.push(['own', target.uid, on]); return { limited: false } },
    blockedUsers: async () => [], inquiryBans: async () => [{ uid: 'you', name: '민수' }, { uid: 'z', name: '' }] satisfies InquiryBan[] })
  const [block, { controller }, { desktop }] = await Promise.all([import('../../src/renderer/src/channels/inquiry-block'), import('../../src/renderer/src/app/ui'), import('../../src/renderer/src/app/store')])
  Object.defineProperty(desktop, 'value', { configurable: true, get: () => ({ activeAccountUid: 'me', contacts: { blocked, items: [] } }) })
  controller.toast = ((text: string) => { said.push(text) }) as typeof controller.toast
  const parts = (node: unknown): Drawn[] => Array.isArray(node) ? node.flatMap(parts) : node && typeof node === 'object' && 'props' in node ? [node as Drawn, ...Object.values((node as Drawn).props).flatMap(parts)] : []
  controller.showLayer = render => {
    const all = parts(render(() => {})), buttons = all.filter(one => one.type === 'button')
    asked.push([String(all[0]!.props.title), ...all.filter(one => one.type === 'p').map(one => String(one.props.children)), ...buttons.map(one => String(one.props.children))])
    ;(buttons[yes ? 1 : 0]!.props.onClick as () => void)(); return 'x'
  }
  return { block, controller, calls, said, asked }
}
test('«차단» asks once, in the words the user chose; only a yes writes, and what failed says so', async () => {
  const yes = await window_([]); await yes.block.blockInquiryPerson('me', person)
  assert.deepEqual(yes.asked, [['민수님을 차단할까요?', '민수님이 이 채널로 보내는 메시지가 더 이상 오지 않아요. 상대에게는 알리지 않아요.', '취소', '차단하기']])
  assert.deepEqual(yes.calls, [['ban', { channelId: 'c1', uid: 'you', on: true }]], 'the channel\'s own; this account\'s list is not touched'); assert.deepEqual(yes.said, ['차단했어요.'])
  const no = await window_([], false); await no.block.blockInquiryPerson('me', person); assert.deepEqual(no.calls, []); assert.deepEqual(no.said, [])
  const failed = await window_([], true, true); await failed.block.blockInquiryPerson('me', person); assert.deepEqual(failed.said, ['사용자를 차단하지 못했어요.'])
})
test('«차단 해제» asks nothing, unless the person is blocked in the 1:1 too: then once, and both are undone', async () => {
  const one = await window_(['other']); assert.equal(await one.block.unblockInquiryPerson('me', person), true)
  assert.deepEqual(one.asked, []); assert.deepEqual(one.calls, [['ban', { channelId: 'c1', uid: 'you', on: false }]]); assert.deepEqual(one.said, ['차단을 해제했어요.'])
  const both = await window_(['you']); assert.equal(await both.block.unblockInquiryPerson('me', person), true)
  assert.deepEqual(both.asked, [['민수님의 차단을 해제할까요?', '다시 메시지를 주고받을 수 있어요.', '취소', '차단 해제']])
  assert.deepEqual(both.calls, [['ban', { channelId: 'c1', uid: 'you', on: false }], ['own', 'you', false]])
  const no = await window_(['you'], false); assert.equal(await no.block.unblockInquiryPerson('me', person), false); assert.deepEqual(no.calls, [])
  const failed = await window_(['you'], true, true); assert.equal(await failed.block.unblockInquiryPerson('me', person), false); assert.deepEqual(failed.calls.map(call => call[0]), ['ban'], 'the 1:1 stays as it is, and the bar with it'); assert.deepEqual(failed.said, ['차단을 해제하지 못했어요.'])
})
test('who sees the bar: the owner alone, with the switch on; blocked by the channel or in the 1:1, for the server asks both', async () => {
  const { block } = await window_(['you']); let told: unknown
  const seen = (thread: Parameters<typeof block.useInquiryBlocked>[1]): unknown => { const Probe = (): null => { told = block.useInquiryBlocked('me', thread); return null }; mounted({ type: Probe, props: {} }).end(); return told }
  assert.equal(seen({ role: 'owner', peerUid: 'you', banned: false }), true); assert.equal(seen({ role: 'owner', peerUid: 'z', banned: false }), false); assert.equal(seen({ role: 'owner', peerUid: 'z', banned: true }), true)
  assert.equal(seen({ role: 'owner', peerUid: 'you' }), null, 'switch off'); assert.equal(seen({ role: 'subscriber', peerUid: '', banned: true }), null); assert.equal(seen({ role: 'subscriber', peerUid: 'you', banned: false }), null, 'the channel\'s owner blocked in the 1:1 is not given away'); assert.equal(seen(null), null)
})
test('the list: a row goes when its person may write again; one the question was refused for stays', async () => {
  const r = await window_(['z'], false); let box: unknown; const ask = r.controller.showLayer
  r.controller.showLayer = render => { box = render(() => {}); return 'x' }; r.block.showInquiryBansBox('me', 'c1'); r.controller.showLayer = ask
  const one = mounted(box); await settle(); assert.ok(one.text.includes('민수') && one.text.includes('알 수 없는 사용자'))
  one.press('알 수 없는 사용자, 차단 해제'); await settle(); assert.ok(one.text.includes('알 수 없는 사용자')); assert.deepEqual(r.calls, [])
  one.press('민수, 차단 해제'); await settle(); assert.ok(!one.text.includes('민수')); assert.equal(r.calls.length, 1); one.end()
})
test('the person opened from the room: the channel\'s block stands in this account\'s own block\'s place, while it is offered', async () => {
  const { calls } = await window_([]), { desktop } = await import('../../src/renderer/src/app/store'), { InquiryPeerPanel } = await import('../../src/renderer/src/channels/channel-inquiry-panel')
  const shows = (banned: boolean | undefined) => {
    const thread = { inquiryId: 'c1_you', channelId: 'c1', role: 'owner', peerUid: 'you', title: '민수', photo: null, ...(banned === undefined ? {} : { banned }) }
    Object.defineProperty(desktop, 'value', { configurable: true, get: () => ({ activeAccountUid: 'me', contacts: { blocked: [], items: [] }, channelInquiries: { thread }, dialogs: [] }) })
    const one = mounted({ type: InquiryPeerPanel, props: { accountUid: 'me', inquiryId: 'c1_you' } }), rows = one.all.filter(node => typeof node.props.label === 'string' && typeof node.props.onClick === 'function')
    return { words: rows.map(node => node.props.label), press: (label: string) => (rows.find(node => node.props.label === label)!.props.onClick as () => void)(), end: () => one.end() }
  }
  const off = shows(undefined); assert.deepEqual(off.words, ['연락처에 추가', '사용자 신고'], 'switch off: as it was'); off.end()
  const open = shows(false); assert.deepEqual(open.words, ['연락처에 추가', '차단', '사용자 신고'])
  open.press('차단'); await settle(); assert.deepEqual(calls, [['ban', { channelId: 'c1', uid: 'you', on: true }]]); open.end()
  const shut = shows(true); assert.deepEqual(shut.words, ['연락처에 추가', '차단 해제', '사용자 신고']); shut.end()
  const info = read('src/renderer/src/info/info-panel.tsx')
  assert.match(info, /channelBlock \? \{ label: channelBlock\.barred \? tr\('차단 해제'\) : tr\('차단'\)[^\n]*\n\s+: \{ label: blocked \? tr\('차단 해제'\) : tr\('사용자 차단'\)/, 'a contact\'s menu too')
  assert.match(info, /blocked \|\| channelBlock \? null : \{ uid,/, 'a report from there offers no block of this account\'s own')
})
test('where they stand: in the room\'s menu and the field\'s place, a recording under way kept; in the channel\'s own list of the owner', () => {
  const panel = read('src/renderer/src/channels/channel-inquiry-panel.tsx'), info = read('src/renderer/src/channels/channel-info-panel.tsx')
  assert.match(panel, /barred !== null && \{ label: barred \? tr\('차단 해제'\) : tr\('차단'\)/)
  assert.match(panel, /<RoundVideoRecorder [^\n]*\n\s+: barred \? <InquiryUnblockBar [^\n]* : <div className="compose-row">/)
  assert.match(info, /useInquiryBlockOn\(accountUid, ready\?\.owned === true\)/); assert.match(info, /\{blocks && <ActionRow [^\n]*tr\('차단한 사람'\)/)
  const table = (lang: string) => JSON.parse(read(`src/shared/i18n/${lang}.json`)) as Record<string, string>
  for (const lang of ['en', 'ja', 'ru']) for (const key of ['차단하기', '차단한 사람', '차단한 사람이 없어요', '{0}님이 이 채널로 보내는 메시지가 더 이상 오지 않아요. 상대에게는 알리지 않아요.', '{0}님의 차단을 해제할까요?', '다시 메시지를 주고받을 수 있어요.']) assert.ok(table(lang)[key], `${lang}: ${key}`)
  assert.equal(table('en')['{0}님이 이 채널로 보내는 메시지가 더 이상 오지 않아요. 상대에게는 알리지 않아요.'], 'Messages from {0} to this channel won’t reach you anymore. They won’t be told.')
})
