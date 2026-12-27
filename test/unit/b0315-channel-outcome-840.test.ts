import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import './b384-dom-stub'
import { ChannelMembershipApi } from '../../src/main/api/channel-membership'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'
import { deleteOutcome, inquiryDeleteOutcome, joinOutcome, leaveOutcome, pressed } from '../../src/renderer/src/app/channel-outcome'
import { desktop } from '../../src/renderer/src/app/store'
import { controller, ui } from '../../src/renderer/src/app/ui'

// #840: joining, leaving and deleting a channel and deleting an inquiry said «결과를 확인하고 있습니다» and nothing looked again.
const uid = 'me', toast = () => ui().toasts.at(-1)?.text ?? '', now = async (): Promise<void> => {}
let revision = 0
const show = (inquiryRows: unknown[] = []): void => desktop.replace({ revision: ++revision, activeAccountUid: uid, connection: 'ready', accountStates: [{ uid }], dialogs: [], openDialogs: [], contacts: { items: [] },
  preferences: {}, channelOperations: [], inquiryRows } as never)
let standings: (string | null)[] = [], gone: { answered: boolean; gone: string[]; waiting?: string[]; stayed?: string[] } = { answered: true, gone: [] }, asked = 0
;(globalThis as unknown as { window: { morse: unknown } }).window.morse = { channelStanding: async () => { asked++; return standings.shift() ?? null }, goneInquiries: async () => { asked++; return gone } }
const run = async (id: string, request: Parameters<ReturnType<typeof pressed>>[0], answers: (string | null)[]): Promise<string> => {
  controller.toast('—'); standings = answers; asked = 0; await pressed(uid, id)(request, now); return toast()
}

test('a joining is told as what became of it: in, asked for, or not', async () => {
  show()
  assert.equal(await run('c1', joinOutcome(uid, 'c1', false), ['joined']), '채널에 가입했습니다.')
  assert.equal(await run('c1', joinOutcome(uid, 'c1', false), ['pending']), '가입 요청을 보냈어요. 채널 소유자 승인 후 입장됩니다.')
  assert.equal(await run('c1', joinOutcome(uid, 'c1', false), ['none', 'none']), '채널에 가입하지 못했어요. 연결을 확인하고 다시 시도해 주세요.'); assert.equal(asked, 2)
  assert.equal(await run('c1', joinOutcome(uid, 'c1', false), ['none', 'joined']), '채널에 가입했습니다.', 'it came in between')
  assert.equal(await run('c1', joinOutcome(uid, 'c1', true), ['pending', 'pending', 'joined']), '채널에 가입했습니다.', 'a request seen waiting behind an invitation is an older one')
  assert.equal(await run('c1', joinOutcome(uid, 'c1', false), [null, null, null, null, null, 'joined']), '—', 'what cannot be read is not guessed at'); assert.equal(asked, 5)
})

test('a leaving and a deletion', async () => {
  show(); let left = 0
  assert.equal(await run('c2', leaveOutcome(uid, 'c2'), ['none']), '채널에서 나갔습니다.')
  assert.equal(await run('c2', leaveOutcome(uid, 'c2'), ['joined', 'gone']), '채널에서 나갔습니다.')
  assert.equal(await run('c2', leaveOutcome(uid, 'c2'), ['joined', 'joined']), '채널에서 나가지 못했습니다. 잠시 후 다시 시도해 주세요.')
  assert.equal(await run('c2', deleteOutcome(uid, 'c2', () => { left++ }), ['joined', 'none']), '채널을 삭제하지 못했습니다. 잠시 후 다시 시도해 주세요.'); assert.equal(left, 0)
  assert.equal(await run('c2', deleteOutcome(uid, 'c2', () => { left++ }), ['gone']), '채널을 삭제했습니다.'); assert.equal(left, 1)
})

test('an inquiry: gone as the server says, there while the lists show it, else not known', async () => {
  show(); let forgot = 0; const request = () => inquiryDeleteOutcome(uid, 'i1', () => { forgot++ })
  gone = { answered: true, gone: ['i1'] }; assert.equal(await run('i1', request(), []), '문의를 삭제했습니다.'); assert.equal(forgot, 1)
  gone = { answered: true, gone: [] }; assert.equal(await run('i1', request(), []), '—', 'an answer that names nothing may be a read that failed')
  show([{ inquiryId: 'i1' }]); assert.equal(await run('i1', request(), []), '문의를 삭제하지 못했어요. 잠시 후 다시 시도해 주세요.'); assert.equal(forgot, 1)
  gone = { answered: true, gone: [], waiting: ['i1'] }; assert.equal(await run('i1', request(), []), '—', 'this device is still at it: not called failed')
  gone = { answered: true, gone: [], stayed: ['i1'] }; assert.equal(await run('i1', request(), []), '—', '#867: left for what came after it: nothing to say'); assert.equal(asked, 1)
})

test('pressed again about the same channel, the older one is not told of any more', async () => {
  show(); controller.toast('—'); standings = ['joined', 'joined']; asked = 0
  const leaving = pressed(uid, 'c3'); void pressed(uid, 'c3')
  await leaving(leaveOutcome(uid, 'c3'), now); assert.deepEqual([toast(), asked], ['—', 0], 'left, then joined again: «나가지 못했습니다» would be wrong')
  const other = pressed(uid, 'c4'); void pressed(uid, 'c5'); standings = ['none']; await other(leaveOutcome(uid, 'c4'), now); assert.equal(toast(), '채널에서 나갔습니다.')
})

test('main reads the channel first, then this account\'s own two documents; what cannot be read is not known', async () => {
  const doc = (fields: FirestoreDocument['fields'] = {}): FirestoreDocument => ({ name: 'x', fields } as FirestoreDocument), channel = `${documents}/channels/c1`
  const at = async (held: Record<string, FirestoreDocument | Error>) => new ChannelMembershipApi('me', { signal: new AbortController().signal } as never, () => {}, () => ({
    getDocument: async (path: string) => { const value = held[path]; if (value instanceof Error) throw value; return value ?? null }, close: () => {} })).standing('c1')
  assert.equal(await at({}), 'gone'); assert.equal(await at({ [channel]: new Error('offline') }), null)
  assert.equal(await at({ [channel]: doc() }), 'none')
  assert.equal(await at({ [channel]: doc(), [`${documents}/users/me/subscriptions/c1`]: doc() }), 'joined')
  assert.equal(await at({ [channel]: doc(), [`${channel}/joinRequests/me`]: doc({ status: { stringValue: 'pending' } }) }), 'pending')
  assert.equal(await at({ [channel]: doc(), [`${channel}/joinRequests/me`]: new Error('refused') }), null)
})

test('the four places look again', () => {
  const read = (path: string) => readFileSync(`src/renderer/src/channels/${path}`, 'utf8')
  for (const [file, outcome] of [['channel-discovery-box.tsx', 'joinOutcome'], ['post-menu.tsx', 'leaveOutcome'], ['channel-info-panel.tsx', 'deleteOutcome'], ['inquiry-delete.ts', 'inquiryDeleteOutcome']] as const)
    assert.match(read(file), new RegExp(`void unknown\\(${outcome}\\(accountUid, `), file)
})
