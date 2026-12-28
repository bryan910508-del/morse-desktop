import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import './b384-dom-stub'
import type { ReactElement } from 'react'
import type { DialogSummary } from '../../src/shared/model'
import { systemNoticeText } from '../../src/shared/system-notices'
import { desktop } from '../../src/renderer/src/app/store'
import { controller, ui } from '../../src/renderer/src/app/ui'
import { leaveChannel } from '../../src/renderer/src/channels/post-menu'
import { groupLeaveText } from '../../src/renderer/src/dialogs/chat-delete-box'
import { blockStranger } from '../../src/renderer/src/history/peer-bar'

// #787 · #793 · #796 · #797 · #798 · #799 · #800 · #806 · #808 (reports/marketing/2026-12-24-irreversible-dialogs.md): a window that asks before something
// that cannot be taken back says what the app then does.
const source = (path: string): string => readFileSync(`src/${path}`, 'utf8')
const dialog = { id: 'c1', kind: 'direct', title: '모르는 사람', participantUids: ['me', 'ann'] } as unknown as DialogSummary

// The box's three switches as main sees them, in the order they arrive.
async function blocking(choice: { report: boolean; remove: boolean }, fails: string[] = [], open = 'c1'): Promise<{ calls: string[]; toasts: string[]; error: string }> {
  const calls: string[] = [], toasts: string[] = []
  const answer = (name: string) => async () => { calls.push(name); if (fails.includes(name)) throw new Error('no'); return [] }
  Object.assign(globalThis.window, { morse: { setBlockedUser: answer('block'), blockedUsers: async () => [], listBlockedUsers: async () => [], report: answer('report'), deleteChat: answer('delete') } })
  const target = controller as unknown as { toast(text: string, tone?: string): void; closeChat(): void }
  target.toast = (text, tone = 'default') => { toasts.push(`${tone}: ${text}`) }; target.closeChat = () => { calls.push('close') }
  Object.assign(ui(), { chatId: open })
  const error = await blockStranger('me', dialog, 'ann', choice).then(() => '', reason => (reason as Error).message)
  return { calls, toasts, error }
}

test('#787 the person is blocked first; the report and the deletion each go by themselves', async () => {
  assert.deepEqual(await blocking({ report: true, remove: true }), { calls: ['block', 'report', 'close', 'delete'], toasts: ['default: 신고하고 차단했어요.'], error: '' })
  assert.deepEqual(await blocking({ report: false, remove: false }), { calls: ['block'], toasts: ['default: 차단했어요.'], error: '' })
  assert.deepEqual((await blocking({ report: false, remove: true }, [], 'c2')).calls, ['block', 'delete'], 'another chat opened since stays open')
})

test('#787 a report that did not get through leaves the person blocked and the chat deleted, and says so', async () => {
  const { calls, toasts, error } = await blocking({ report: true, remove: true }, ['report'])
  assert.deepEqual(calls, ['block', 'report', 'close', 'delete']); assert.equal(error, '')
  assert.equal(toasts.length, 1); assert.match(toasts[0]!, /^error: 차단했어요\.\n/)
  assert.match((await blocking({ report: true, remove: true }, ['delete'])).toasts[0]!, /^error: 신고하고 차단했어요\.\n/)
})

test('#787 a block that failed is the end of it: nothing is reported or deleted', async () => {
  const { calls, toasts, error } = await blocking({ report: true, remove: true }, ['block'])
  assert.deepEqual(calls, ['block']); assert.deepEqual(toasts, []); assert.equal(error, 'no')
})

test('#798 leaving a channel names it, says the discussion goes too, and says what coming back needs only where it needs it', async () => {
  const asked: { title: string; text: string }[] = []
  ;(controller as unknown as { showLayer(draw: (close: () => void) => ReactElement<{ title: string; children: ReactElement<{ children: string }> }>): void }).showLayer = draw => { const { title, children } = draw(() => {}).props; asked.push({ title, text: children.props.children }) }
  const channel = (id: string, type: string, joinPolicy: string | null) => ({ id, type, status: 'ready', access: { joinPolicy: { value: joinPolicy, origin: 'stored' } } })
  desktop.replace({ revision: 1, activeAccountUid: 'me', dialogs: [], contacts: { items: [] }, preferences: {}, channels: { items: [channel('open', 'public', 'open'), channel('ask', 'public', 'approval'), channel('mine', 'private', 'open'), channel('odd', 'unknown', null)] } } as never)
  for (const id of ['open', 'ask', 'mine', 'odd', 'gone']) void leaveChannel('me', id, '산책')
  const said = '새 게시물이 오지 않고, 채널 토론방에서도 나가요.', back = '\n다시 들어오려면 초대 링크나 채널 소유자의 승인이 필요해요.'
  assert.deepEqual(asked.map(each => each.text), [said, said + back, said + back, said, said]); assert.ok(asked.every(each => each.title === '산책 채널 구독을 취소할까요?'))
})

test('#793 leaving a group is said the same from the list and from its info; the owner is told who comes after', () => {
  const said = '그룹이 목록에서 사라지고 새 메시지가 오지 않아요. 내가 보낸 메시지는 그룹에 남아요.'
  assert.equal(groupLeaveText(3, false), said); assert.equal(groupLeaveText(3, true), `${said}\n방장은 다른 멤버에게 넘어가요.`)
  assert.match(groupLeaveText(1, true), /^혼자 참여 중이에요/)
  for (const path of ['renderer/src/dialogs/dialogs-widget.tsx', 'renderer/src/info/info-panel.tsx']) assert.match(source(path), /const text = groupLeaveText\(participantCount, owner\)/, path)
})

test('#799 · #808 a reset of the two-step password is never said to happen by itself', () => {
  assert.match(systemNoticeText({ kind: 'passwordResetRequested', resetAt: 1798300000000 } as never, ''), /부터 비밀번호를 끌 수 있어요\. 본인이 아니면/)
  for (const path of ['renderer/src/settings/two-step-box.tsx', 'renderer/src/auth/password-step.tsx', 'shared/system-notices.ts']) assert.doesNotMatch(source(path), /비밀번호가 꺼/, path)
})

test('#796 · 다-11 a session ended and an account logged out of this computer say what goes with them', () => {
  assert.equal(source('renderer/src/settings/security-boxes.tsx').match(/그 기기에만 있는 비밀 대화와 보내지 못한 메시지는 지워지고 되살릴 수 없어요/g)?.length, 2, 'one session · all the others')
  for (const path of ['renderer/src/settings/settings-box.tsx', 'renderer/src/window/lock-screen.tsx', 'renderer/src/auth/intro.tsx']) assert.match(source(path), /onlyHereNote\(\)/, path)
  // What the words name is what the account's store lets go of.
  const worker = source('main/storage/delivery-worker.ts'), purge = worker.slice(worker.indexOf("case 'close':")).split('\n')[1]!
  for (const table of ['chat_backgrounds', 'chat_background_photos', 'contact_personal_photos', 'message_bookmarks', 'event_reminders']) assert.ok(purge.includes(`DELETE FROM ${table};`), table)
})
