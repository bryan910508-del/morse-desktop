// #761 (reports/server/2026-12-24-761-discussion-restore.md; the iPhone's form, board 12-25 09:35): the people taken out of a channel's discussion, for its owner and the
// admins who manage its people — who they are, newest first — and letting one of them back. The person is not added: they may join again.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { mounted, settle } from './mounted'
import { MorseCallableFailure } from '../../src/main/network/morse-callable'
import { AccountToolsApi } from '../../src/main/api/account-tools'
import { channelManagesPeople } from '../../src/main/accounts/channel-delete-authority'
import type { AccountAuthorization } from '../../src/main/messaging/outbox'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'
import { discussionBansRequest, discussionRestore, type DiscussionBan } from '../../src/shared/discussion-bans'

const read = (path: string): string => readFileSync(path, 'utf8')
const put = (name: string, value: unknown): void => { Object.defineProperty(globalThis, name, { value, configurable: true, writable: true }) }
const page = new EventTarget() as EventTarget & Record<string, unknown>
put('window', page); put('document', Object.assign(new EventTarget(), { documentElement: { style: {} }, hidden: false, hasFocus: () => true })); put('navigator', { language: 'ko', platform: 'MacIntel', userAgent: '' })
put('localStorage', { getItem: () => null, setItem() {}, removeItem() {} }); put('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} })); page.matchMedia = globalThis.matchMedia
const bridge = (own: Record<string, unknown>): void => { page.morse = new Proxy({ language: 'ko', onEvent: () => () => {}, ...own }, { get: (all, name) => name in all ? all[name as keyof typeof all] : () => new Promise(() => {}) }) }
bridge({})

const server = (answer: (name: string, data: Record<string, unknown>) => unknown) => {
  const api = new AccountToolsApi('me', {} as AccountAuthorization, () => true), calls: [string, Record<string, unknown>][] = []
  ;(api as unknown as Record<string, unknown>).call = async (name: string, data: Record<string, unknown>) => { calls.push([name, data]); return answer(name, data) }
  return { api, calls }
}
const person = (uid: string, removedAt: number | null, more: Record<string, unknown> = {}) => ({ uid, displayName: `이름 ${uid}`, photoURL: 'https://x/y.jpg', accountDeleted: false, removedAt, ...more })

test('every page is read; newest first, one with no time last; accounts that are gone are left out; no picture address leaves main', async () => {
  const { api, calls } = server((_name, data) => data.after === 'b2' ? { members: [person('c3', 300), person('d4', null)] } : { members: [person('a1', 100), person('b2', 500, { accountDeleted: true })], next: 'b2' })
  assert.deepEqual(await api.discussionBans('c1'), [{ uid: 'c3', name: '이름 c3' }, { uid: 'a1', name: '이름 a1' }, { uid: 'd4', name: '이름 d4' }])
  assert.deepEqual(calls, [['listChannelDiscussionBans', { channelId: 'c1' }], ['listChannelDiscussionBans', { channelId: 'c1', after: 'b2' }]])
})
test('a page that points back to where it was asked from ends the reading; an answer that is no list is no empty list', async () => {
  const round = server(() => ({ members: [person('a1', 1)], next: 'a1' }))
  assert.equal((await round.api.discussionBans('c1')).length, 1); assert.equal(round.calls.length, 2)
  await assert.rejects(server(() => ({ ok: true })).api.discussionBans('c1'), { message: '목록을 불러오지 못했어요.' })
})
test('letting one back: under the server\'s own name; one let back already is let back; a refusal and a lost connection say so', async () => {
  const { api, calls } = server(() => ({ ok: true, restored: false }))
  await api.restoreDiscussionMember({ channelId: 'c1', uid: 'a1' }); assert.deepEqual(calls, [['restoreChannelDiscussionMember', { channelId: 'c1', memberUid: 'a1' }]])
  const failing = (error: Error) => server(() => { throw error }).api.restoreDiscussionMember({ channelId: 'c1', uid: 'a1' })
  await assert.rejects(failing(new MorseCallableFailure('answered', 'PERMISSION_DENIED')), { message: '이 작업을 할 수 없어요. 대화나 게시물이 삭제됐거나 권한이 바뀌었을 수 있어요.' })
  await assert.rejects(failing(new MorseCallableFailure('not-sent', '')), { message: '바꾸지 못했어요. 연결을 확인해 주세요.' })
  await assert.rejects(server(() => ({})).api.restoreDiscussionMember({ channelId: 'c1', uid: 'a1' }), { message: '바꾸지 못했어요. 연결을 확인해 주세요.' })
})
test('what goes over the bridge is checked', () => {
  assert.equal(discussionBansRequest('c1'), 'c1'); assert.deepEqual(discussionRestore({ channelId: 'c1', uid: 'a1' }), { channelId: 'c1', uid: 'a1' })
  for (const raw of [null, '', 'a/b', 1]) assert.throws(() => discussionBansRequest(raw))
  for (const raw of [null, {}, { channelId: 'c1' }, { channelId: 'c1', uid: '' }, { channelId: 'c1', uid: 'a1', more: 1 }]) assert.throws(() => discussionRestore(raw))
})
test('who sees it: the channel\'s owner, and an admin of it who manages its people — as the server asks (morse-discussion-bans.js managerOf)', () => {
  const root = `${documents}/channels/c1`, at = { seconds: '1', nanos: 0 }
  const channel = { name: root, updateTime: at, fields: { ownerId: { stringValue: 'boss' } } } as unknown as FirestoreDocument
  const admin = (uid: string, right?: boolean) => ({ name: `${root}/admins/${uid}`, updateTime: at, fields: { permissions: { mapValue: { fields: right === undefined ? {} : { canManageSubscribers: { booleanValue: right } } } } } } as unknown as FirestoreDocument)
  assert.equal(channelManagesPeople('boss', channel, undefined), true); assert.equal(channelManagesPeople('me', channel, admin('me', true)), true)
  assert.equal(channelManagesPeople('me', channel, admin('me', false)), false); assert.equal(channelManagesPeople('me', channel, admin('me')), false)
  assert.equal(channelManagesPeople('me', channel, admin('ann', true)), false); assert.equal(channelManagesPeople('me', channel, undefined), false)
  assert.match(read('src/main/accounts/channel-discussion-history.ts'), /dialog\.summary\.managesPeople = false\n/)
  assert.match(read('src/main/accounts/channel-discussion-history.ts'), /dialog\.summary\.managesPeople = channelManagesPeople\(this\.uid, channel, batch\.rows\.get\(`\$\{path\}\/admins\/\$\{this\.uid\}`\)\)/)
  assert.match(read('src/renderer/src/info/info-panel.tsx'), /Boolean\(dialog\.managesPeople && dialog\.channelId\) && \{ label: tr\('내보낸 사람'\)[^\n]*showDiscussionBansBox\(accountUid, dialog\.channelId!\)/)
})

const box = async (own: Record<string, unknown>) => {
  bridge(own)
  const [{ showDiscussionBansBox }, { controller }] = await Promise.all([import('../../src/renderer/src/boxes/discussion-bans-box'), import('../../src/renderer/src/app/ui')])
  const toasts: string[] = []; controller.toast = ((words: string) => { toasts.push(words) }) as typeof controller.toast
  let drawn: unknown; const show = controller.showLayer; controller.showLayer = render => { drawn = render(() => {}); return 'x' }
  try { showDiscussionBansBox('me', 'c1') } finally { controller.showLayer = show }
  const one = mounted(drawn); await settle(); return { one, toasts }
}
const two: DiscussionBan[] = [{ uid: 'a1', name: '가' }, { uid: 'b2', name: '' }]
test('«다시 허용» asks nothing more: the row goes when the server has answered, with a line that says so; the note says they are not added', async () => {
  const asked: unknown[] = []; let done = (): void => {}
  const { one, toasts } = await box({ discussionBans: async () => two, restoreDiscussionMember: (_uid: string, edit: unknown) => { asked.push(edit); return new Promise<void>(resolve => { done = resolve }) } })
  assert.ok(one.text.includes('가')); assert.ok(one.text.includes('알 수 없는 사용자')); assert.ok(one.text.includes('다시 허용해도 저절로 들어오지는 않아요. 본인이 토론방에 다시 참여할 수 있게 돼요.'))
  one.press('가님 다시 허용'); assert.deepEqual(asked, [{ channelId: 'c1', uid: 'a1' }]); assert.ok(one.text.includes('가'), 'not before the answer'); assert.throws(() => one.press('가님 다시 허용'), 'once')
  done(); await settle(); assert.deepEqual(toasts, ['가님이 토론방에 다시 참여할 수 있어요']); assert.throws(() => one.find('가님 다시 허용')); assert.ok(one.text.includes('알 수 없는 사용자'), 'the other stays')
  one.press('알 수 없는 사용자님 다시 허용'); done(); await settle(); assert.ok(one.text.includes('내보낸 사람이 없어요')); one.end()
})
test('one that could not be let back stays, and may be pressed again; a list that was not read can be asked for again', async () => {
  let fails = true
  const { one, toasts } = await box({ discussionBans: async () => { if (fails) throw new Error('x'); return two }, restoreDiscussionMember: async () => { throw new Error('x') } })
  assert.ok(one.text.includes('목록을 불러오지 못했어요.')); fails = false; one.press('다시 시도'); await settle()
  one.press('가님 다시 허용'); await settle(); assert.deepEqual(toasts, ['바꾸지 못했어요. 연결을 확인해 주세요.']); assert.equal(one.find('가님 다시 허용').props.disabled, false); one.end()
})
test('the words are in the three tables', () => {
  const words: Record<string, Record<string, string>> = {
    '내보낸 사람': { en: 'Removed users', ru: 'Удалённые участники', ja: '退出させたユーザー' }, '다시 허용': { en: 'Allow', ru: 'Разрешить', ja: '許可' } }
  const others = ['{0}님 다시 허용', '{0}님이 토론방에 다시 참여할 수 있어요', '내보낸 사람이 없어요', '이 작업을 할 수 없어요. 대화나 게시물이 삭제됐거나 권한이 바뀌었을 수 있어요.', '바꾸지 못했어요. 연결을 확인해 주세요.', '다시 허용해도 저절로 들어오지는 않아요. 본인이 토론방에 다시 참여할 수 있게 돼요.']
  for (const lang of ['en', 'ru', 'ja']) {
    const table = JSON.parse(read(`src/shared/i18n/${lang}.json`)) as Record<string, string>
    for (const [key, value] of Object.entries(words)) assert.equal(table[key], value[lang], `${lang}: ${key}`)
    for (const key of others) assert.ok(table[key], `${lang}: ${key}`)
  }
})
