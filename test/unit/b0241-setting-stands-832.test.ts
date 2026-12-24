import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { beforeEach, test } from 'node:test'
import './b384-dom-stub'
import { AccountToolsApi } from '../../src/main/api/account-tools'
import { AccountSession } from '../../src/main/accounts/session'
import { MorseCallableFailure } from '../../src/main/network/morse-callable'
import { DocumentWriteFailure, type ReadCredentials } from '../../src/main/network/firestore-rpc'
import { AccountSetting, autoDeleteDefault, autoDeleteMonths, privateMode } from '../../src/renderer/src/app/account-settings'
import { controller } from '../../src/renderer/src/app/ui'

// #832 (review 12-24, marketing's error-texts 6): three settings went on showing what was picked when it was not kept — the account's own deletion
// after a long absence («끔» shown, six months kept), private mode, and the auto-delete of new chats. Refused → what was there; no answer → what
// the server has; not known → what was there, and that it is not known.
const unsure = '저장됐는지 확인하지 못했어요. 연결된 뒤 이 설정을 다시 확인해 주세요.'
const said: [string, string | undefined][] = []; controller.toast = (text, tone) => { said.push([text, tone]) }
beforeEach(() => { said.length = 0 })
const settle = async (): Promise<void> => { for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve)) }
function answers<T>() { const asked: { value: T; give(value: T | 'unconfirmed'): void; refuse(reason: Error): void }[] = []
  return { asked, write: (_uid: string, value: T) => new Promise<T | 'unconfirmed'>((give, refuse) => { asked.push({ value, give, refuse }) }) } }

test('a pick shows at once; refused, what was kept is shown again with the reason', async () => {
  const { asked, write } = answers<number>(), setting = new AccountSetting<number>(async () => 6, write, () => '못 저장함')
  await setting.load('me'); assert.equal(setting.value('me'), 6); assert.equal(setting.value('other'), null)
  void setting.pick('me', 0); assert.equal(setting.value('me'), 0); await settle(); assert.equal(asked.length, 1)
  asked[0]!.refuse(new Error('자동 회원 탈퇴 기간을 저장하지 못했습니다.')); await settle()
  assert.equal(setting.value('me'), 6); assert.deepEqual(said, [['자동 회원 탈퇴 기간을 저장하지 못했습니다.', 'error']])
  void setting.pick('me', 0); await settle(); asked[1]!.give(0); await settle(); assert.equal(setting.value('me'), 0); assert.equal(said.length, 1)
})

test('no answer: what the server has is shown; not known either, what was kept — and that it is not known', async () => {
  const { asked, write } = answers<number>(); let stored = 6; const setting = new AccountSetting<number>(async () => stored, write, () => '못 저장함')
  await setting.load('me')
  void setting.pick('me', 0); await settle(); asked[0]!.give(0); await settle(); assert.deepEqual([setting.value('me'), said.length], [0, 0], 'it had been carried out')
  void setting.pick('me', 3); await settle(); asked[1]!.give(12); await settle(); assert.deepEqual([setting.value('me'), said], [12, [['못 저장함', 'error']]], 'the server has another')
  void setting.pick('me', 0); await settle(); asked[2]!.give('unconfirmed'); await settle(); assert.deepEqual([setting.value('me'), said.at(-1)], [12, [unsure, 'error']])
  // Looked at again when connected: the server's.
  stored = 0; await setting.load('me'); assert.equal(setting.value('me'), 0)
})

test('picks go one after another: one picked over is not sent, and only the last one\'s answer changes the screen', async () => {
  const { asked, write } = answers<number>(), setting = new AccountSetting<number>(async () => 6, write, () => '못 저장함'); await setting.load('me')
  void setting.pick('me', 1); await settle(); void setting.pick('me', 3); void setting.pick('me', 0); await settle()
  assert.deepEqual(asked.map(each => each.value), [1]); assert.equal(setting.value('me'), 0)
  asked[0]!.give(1); await settle(); assert.deepEqual(asked.map(each => each.value), [1, 0]); assert.equal(setting.value('me'), 0)
  asked[1]!.refuse(new Error('못 저장함')); await settle(); assert.equal(setting.value('me'), 1, 'the one before was kept'); assert.equal(said.length, 1)
  // Refused with a later one on the screen: said by the last one alone.
  void setting.pick('me', 3); await settle(); void setting.pick('me', 12); asked[2]!.refuse(new Error('못 저장함')); await settle(); assert.equal(setting.value('me'), 12); asked[3]!.give(12); await settle(); assert.equal(said.length, 1)
})

test('what was asked before a pick, or while one is sent, does not take its place; a refused read leaves what is shown', async () => {
  const { asked, write } = answers<boolean>(), reads: { give(value: boolean): void; fail(): void }[] = []
  const setting = new AccountSetting<boolean>(() => new Promise((give, no) => { reads.push({ give, fail: () => no(new Error('offline')) }) }), write, () => '못 바꿈')
  void setting.load('me'); void setting.pick('me', true); await settle(); reads[0]!.give(false); await settle(); assert.equal(setting.value('me'), true)
  void setting.load('me'); assert.equal(reads.length, 1, 'not asked while one is sent'); asked[0]!.give(true); await settle()
  void setting.load('me'); reads[1]!.fail(); await settle(); assert.equal(setting.value('me'), true)
  // Another account's is its own.
  void setting.load('other'); reads[2]!.give(false); await settle(); assert.deepEqual([setting.value('me'), setting.value('other')], [true, false])
})

const credentials = { signal: new AbortController().signal, authorize: async () => ({ idToken: 'id', appCheckToken: 'check', expiresAt: Date.now() + 3600000 }), storageScope: 'me:1' } as unknown as ReadCredentials
// Only the network is not the real one: what the writes and the reads come to.
function tools(write: () => Promise<void>, fields: () => Record<string, unknown> | null) {
  const api = new AccountToolsApi('me', credentials as never, () => {}), calls: unknown[] = []
  Object.assign(api, {
    read: async (work: (reader: unknown, signal: AbortSignal) => Promise<unknown>) => work({ updateUserFields: write, setAccountDefaultAutoDelete: write,
      getDocument: async () => { const f = fields(); if (!f) throw new Error('offline'); return { fields: f } } }, credentials.signal),
    call: async (name: string, data: unknown) => { calls.push([name, data]); await write(); return { ok: true } }
  })
  return { api, calls }
}
const lost = async (): Promise<void> => { throw new DocumentWriteFailure(true) }, noAnswer = async (): Promise<void> => { throw new MorseCallableFailure('unknown', 'UNKNOWN') }
const user = (isPrivate: boolean, months: number) => () => ({ isPrivate: { booleanValue: isPrivate }, privacy: { mapValue: { fields: { autoDeleteAccountMonths: { integerValue: String(months) } } } } })

test('main: a write without an answer is looked up once on the server, and says so when that cannot be read', async () => {
  assert.equal(await tools(async () => {}, () => null).api.setPrivateMode(true), true, 'an answered write is not looked up')
  assert.equal(await tools(lost, user(true, 6)).api.setPrivateMode(true), true); assert.equal(await tools(lost, user(false, 6)).api.setPrivateMode(true), false)
  assert.equal(await tools(lost, () => null).api.setPrivateMode(true), 'unconfirmed')
  assert.equal(await tools(noAnswer, user(false, 0)).api.setAutoDeleteMonths(0), 0); assert.equal(await tools(noAnswer, user(false, 6)).api.setAutoDeleteMonths(0), 6)
  assert.equal(await tools(noAnswer, () => null).api.setAutoDeleteMonths(0), 'unconfirmed')
  const chats = (seconds: number) => () => ({ defaultAutoDeleteSeconds: { integerValue: String(seconds) } })
  assert.equal(await tools(lost, chats(86400)).api.setAccountAutoDeleteDefault(86400, 0), 86400); assert.equal(await tools(lost, chats(0)).api.setAccountAutoDeleteDefault(86400, 0), 0)
  assert.equal(await tools(lost, () => null).api.setAccountAutoDeleteDefault(86400, 0), 'unconfirmed')
})

test('main: a refusal, and a request that never left, are refusals', async () => {
  let read = 0; const looked = () => { read++; return {} }
  for (const failure of [new MorseCallableFailure('answered', 'PERMISSION_DENIED'), new MorseCallableFailure('not-sent', 'UNAVAILABLE')])
    await assert.rejects(async () => tools(async () => { throw failure }, looked).api.setAutoDeleteMonths(0), /자동 회원 탈퇴 기간을 저장하지 못했습니다/)
  await assert.rejects(async () => tools(async () => { throw new DocumentWriteFailure(false, 7) }, looked).api.setPrivateMode(true), /비공개 모드를 바꾸지 못했습니다/)
  await assert.rejects(async () => tools(async () => { throw new DocumentWriteFailure(false, 7) }, looked).api.setAccountAutoDeleteDefault(0, 0), /자동 삭제 설정을 저장할 수 없어요/)
  assert.equal(read, 0)
})

test('main: new chats go on with the period that is known, and a write not known of is asked again', async () => {
  const session = Object.create(AccountSession.prototype) as AccountSession, set: (number | 'unconfirmed')[] = [], reads: (() => Promise<number>)[] = []; let read = 0
  Object.assign(session, { accountAutoDeleteSeconds: 604800, autoDeleteUnsure: false, autoDeleteWrites: 0, events: { notifications: { preferences: () => ({ autoDeleteDefaultSeconds: 0 }) } },
    accountTools: { setAccountAutoDeleteDefault: async () => set.shift(), accountAutoDeleteDefault: () => { read++; return reads.shift()!() } } })
  const known = () => (session as unknown as { accountAutoDeleteSeconds: number }).accountAutoDeleteSeconds
  set.push('unconfirmed'); assert.equal(await session.setAutoDeleteDefault(86400), 'unconfirmed'); assert.equal(known(), 604800, 'not taken as kept')
  reads.push(async () => { throw new Error('offline') }); assert.equal(await session.autoDeleteDefault(), 604800); assert.equal(read, 1)
  reads.push(async () => 86400); assert.equal(await session.autoDeleteDefault(), 86400); assert.equal(await session.autoDeleteDefault(), 86400); assert.deepEqual([read, known()], [2, 86400], 'asked until it is known')
  // Read across a write: older than the write's answer.
  set.push('unconfirmed', 0); await session.setAutoDeleteDefault(604800); let give!: (seconds: number) => void; reads.push(() => new Promise(resolve => { give = resolve }))
  const asked = session.autoDeleteDefault(); assert.equal(await session.setAutoDeleteDefault(0), 0); give(604800); assert.equal(await asked, 0); assert.equal(known(), 0)
})

test('the three settings are shown from there, and the window with the periods follows it too', async () => {
  const box = readFileSync('src/renderer/src/settings/settings-box.tsx', 'utf8'), chats = readFileSync('src/renderer/src/boxes/auto-delete-box.tsx', 'utf8')
  assert.match(box, /name="auto-delete-months" checked=\{months === value\}\n\s*onChange=\{\(\) => \{ void autoDeleteMonths\.pick\(accountUid, value\) \}\}/); assert.doesNotMatch(box, /defaultChecked=\{months/)
  assert.match(box, /function AutoDeleteMonthsBox[^\n]*\n\s*const months = autoDeleteMonths\.use\(accountUid\)/, 'read by the window itself')
  assert.match(box, /checked=\{isPrivate \?\? false\} disabled=\{isPrivate === null\} onChange=\{next => \{ void privateMode\.pick\(accountUid, next\) \}\}/)
  assert.match(chats, /const seconds = autoDeleteDefault\.use\(accountUid\)/); assert.match(chats, /void autoDeleteDefault\.pick\(accountUid, value\)/)
  // Each to its own request.
  const asked: unknown[] = [], morse = { accountPrivacy: async () => ({ isPrivate: true, autoDeleteMonths: 12 }), accountAutoDeleteDefault: async () => 86400,
    setPrivateMode: async (...a: unknown[]) => { asked.push(['private', ...a]); return a[1] }, setAutoDeleteMonths: async (...a: unknown[]) => { asked.push(['months', ...a]); return a[1] }, setAccountAutoDeleteDefault: async (...a: unknown[]) => { asked.push(['chats', ...a]); return a[1] } }
  Object.assign(globalThis.window ?? (globalThis as { window?: object }).window ?? {}, { morse })
  await Promise.all([privateMode.load('me'), autoDeleteMonths.load('me'), autoDeleteDefault.load('me')]); assert.deepEqual([privateMode.value('me'), autoDeleteMonths.value('me'), autoDeleteDefault.value('me')], [true, 12, 86400])
  await privateMode.pick('me', false); await autoDeleteMonths.pick('me', 0); await autoDeleteDefault.pick('me', 0); assert.deepEqual(asked, [['private', 'me', false], ['months', 'me', 0], ['chats', 'me', 0]]); assert.equal(said.length, 0)
})
