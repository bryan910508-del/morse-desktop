import assert from 'node:assert/strict'
import { test } from 'node:test'
import './b384-dom-stub'
import type { DialogSummary } from '../../src/shared/model'
import { desktop } from '../../src/renderer/src/app/store'
import { controller, ui } from '../../src/renderer/src/app/ui'
import { setBlocked } from '../../src/renderer/src/app/blocked-users'
import { blockStranger } from '../../src/renderer/src/history/peer-bar'

// #1075: with a poor connection a block waited for things it does not need: the report's answer, the list of names read again, and the server's
// word on the person's other accounts.
const dialog = { id: 'c1', kind: 'direct', title: '모르는 사람', participantUids: ['me', 'ann'] } as unknown as DialogSummary
const turn = (): Promise<void> => new Promise(resolve => setImmediate(resolve))
const never = (): Promise<never> => new Promise(() => {})
let revision = 0
function open(morse: Record<string, unknown>): { calls: string[]; toasts: string[] } {
  const calls: string[] = [], toasts: string[] = []
  const heard = Object.fromEntries(Object.entries(morse).map(([name, work]) => [name, () => { calls.push(name); return (work as () => unknown)() }]))
  Object.assign(globalThis.window, { morse: { blockedUsers: never, ...heard } })
  const target = controller as unknown as { toast(text: string): void; closeChat(): void }
  target.toast = text => { toasts.push(text) }; target.closeChat = () => { calls.push('chat closed') }
  Object.assign(ui(), { chatId: 'c1' }); listed([])
  return { calls, toasts }
}
const listed = (blocked: string[]): void => desktop.replace({ revision: ++revision, activeAccountUid: 'me', dialogs: [], contacts: { items: [], blocked }, preferences: {} } as never)

test('#1075 the box and the chat go once the person is blocked, whatever the report is waiting for', async () => {
  let reported = (): void => {}
  const { calls, toasts } = open({ setBlockedUser: async () => ({ limited: false }), report: () => new Promise<void>(resolve => { reported = resolve }), deleteChat: async () => {} })
  const all = blockStranger('me', dialog, 'ann', { report: true, remove: true, blocked: () => calls.push('box closed') })
  await turn()
  assert.deepEqual(calls, ['setBlockedUser', 'box closed', 'report', 'chat closed', 'deleteChat']); assert.deepEqual(toasts, [])
  reported(); await all
  assert.deepEqual(toasts, ['신고하고 차단했어요.'])
})

test('#1075 the account\'s own list having the person is enough: the answer about their other accounts is told when it comes', async () => {
  let answer = (_value: { limited: boolean }): void => {}
  const { calls, toasts } = open({ setBlockedUser: () => new Promise(resolve => { answer = resolve }), deleteChat: async () => {} })
  const all = blockStranger('me', dialog, 'ann', { report: false, remove: true, wider: true, blocked: () => calls.push('box closed') })
  await turn(); assert.deepEqual(calls, ['setBlockedUser'], 'not blocked yet: nothing is closed or deleted')
  listed(['ann']); await turn()
  assert.deepEqual(calls, ['setBlockedUser', 'box closed', 'chat closed', 'deleteChat'])
  answer({ limited: true }); await all
  assert.equal(toasts.length, 1); assert.match(toasts[0]!, /^이 계정은 차단했어요/)
})

test('#1075 a block that failed keeps the box, the chat and the report', async () => {
  const { calls } = open({ setBlockedUser: async () => { throw new Error('no') }, report: async () => {}, deleteChat: async () => {} })
  await assert.rejects(blockStranger('me', dialog, 'ann', { report: true, remove: true, blocked: () => calls.push('box closed') }), /no/)
  assert.deepEqual(calls, ['setBlockedUser'])
})

test('#1075 a block does not wait for the list of names to be read again', async () => {
  open({ setBlockedUser: async () => ({ limited: false }) })
  assert.deepEqual(await Promise.race([setBlocked('me', { uid: 'ann', userId: '', displayName: '안나' }, true), turn().then(() => 'waited')]), { limited: false })
})
