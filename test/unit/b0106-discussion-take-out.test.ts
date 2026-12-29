// The review 12-25 10:32: taking someone out of a channel's discussion room, as on the phones (iOS GroupProfileView.removeMember → removeChannelDiscussionMember, #802's
// question with the words of #761). The subscription stays; the person cannot come in again until let back («차단한 사람»).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { MorseCallableFailure } from '../../src/main/network/morse-callable'
import { AccountToolsApi } from '../../src/main/api/account-tools'
import type { AccountAuthorization } from '../../src/main/messaging/outbox'
import { takeOutFailed, takeOutQuestion, takeOutUnknown, takeOutWord, takesOut } from '../../src/shared/discussion-bans'

const read = (path: string): string => readFileSync(path, 'utf8')
const server = (answer: () => unknown) => {
  const api = new AccountToolsApi('me', {} as AccountAuthorization, () => true), calls: [string, Record<string, unknown>][] = []
  ;(api as unknown as Record<string, unknown>).call = async (name: string, data: Record<string, unknown>) => { calls.push([name, data]); return answer() }
  return { api, calls }
}
const edit = { channelId: 'c1', uid: 'a1' }

test('the server is asked under its own name; its answer is «done»', async () => {
  const { api, calls } = server(() => ({ ok: true, chatId: 'channel_discuss_c1' }))
  assert.equal(await api.takeOutOfDiscussion(edit), 'done'); assert.deepEqual(calls, [['removeChannelDiscussionMember', { channelId: 'c1', memberUid: 'a1' }]])
})
test('a refusal and a line that never left are said; an answer not known is not called done, and not called refused', async () => {
  const failing = (error: Error) => server(() => { throw error }).api.takeOutOfDiscussion(edit)
  for (const error of [new MorseCallableFailure('answered', 'PERMISSION_DENIED'), new MorseCallableFailure('not-sent', '')]) await assert.rejects(failing(error), { message: '사용자를 차단하지 못했어요.' })
  assert.equal(await failing(new MorseCallableFailure('unknown', '')), 'unconfirmed'); assert.equal(await server(() => ({})).api.takeOutOfDiscussion(edit), 'unconfirmed')
})
test('who may be taken out: in a group anyone but me, by its owner; in a discussion anyone but me and the channel\'s owner, by those who manage its people', () => {
  const group = { discussion: false, owner: true, managesPeople: false, createdBy: 'me' }, room = { discussion: true, owner: false, managesPeople: true, createdBy: 'boss' }
  assert.equal(takesOut(group, { uid: 'a1', self: false }), true); assert.equal(takesOut(group, { uid: 'me', self: true }), false); assert.equal(takesOut({ ...group, owner: false }, { uid: 'a1', self: false }), false)
  assert.equal(takesOut(room, { uid: 'a1', self: false }), true); assert.equal(takesOut(room, { uid: 'me', self: true }), false); assert.equal(takesOut(room, { uid: 'boss', self: false }), false)
  assert.equal(takesOut({ ...room, managesPeople: false }, { uid: 'a1', self: false }), false, 'a subscriber'); assert.equal(takesOut({ ...room, managesPeople: undefined }, { uid: 'a1', self: false }), false, 'not known yet')
})
test('the question: a group\'s as before, a discussion\'s with what stays and what does not', () => {
  assert.deepEqual(takeOutQuestion('가', false), { title: '멤버 내보내기', text: '가님을 그룹에서 내보낼까요?' })
  assert.deepEqual(takeOutQuestion('가', true), { title: '가님을 토론방에서 차단할까요?', text: '채널 구독은 그대로이고, 차단을 해제하기 전에는 토론방에 들어올 수 없어요.' })
  const words: Record<string, [string, string]> = {
    en: ['Block {0} from the discussion?', "They stay subscribed to the channel but can't rejoin the discussion until you unblock them."],
    ru: ['Заблокировать участника {0} в обсуждении?', 'Подписка на канал сохранится, но вернуться в обсуждение можно будет только после разблокировки.'],
    ja: ['{0}さんをディスカッションでブロックしますか？', 'チャンネル登録はそのままですが、ブロックを解除するまでディスカッションには参加できません。'] }
  for (const [lang, [title, text]] of Object.entries(words)) {
    const table = JSON.parse(read(`src/shared/i18n/${lang}.json`)) as Record<string, string>
    assert.equal(table['{0}님을 토론방에서 차단할까요?'], title); assert.equal(table['채널 구독은 그대로이고, 차단을 해제하기 전에는 토론방에 들어올 수 없어요.'], text)
  }
})
test('#1216 the word is of the room: «차단» where the person cannot come back until let, «내보내기» in a group, and so in what is said when it fails', () => {
  assert.deepEqual([takeOutWord(true), takeOutWord(false)], ['차단', '내보내기'])
  assert.match(takeOutFailed(true), /차단하지 못했/); assert.match(takeOutFailed(false), /내보내지 못했/); assert.match(takeOutUnknown(true), /^차단했는지 아직/); assert.match(takeOutUnknown(false), /^내보내기 결과를 아직/)
  const panel = read('src/renderer/src/info/info-panel.tsx'); assert.doesNotMatch(panel, /tr\('내보내기'\)|내보낸 사람/)
})
test('the row\'s menu has it, and it goes the way of its room', () => {
  const panel = read('src/renderer/src/info/info-panel.tsx'), main = read('src/main/index.ts')
  assert.match(panel, /takesOut\(\{ discussion: current\.discussion, owner, managesPeople: dialog\.managesPeople, createdBy: dialog\.createdBy \}, member\)/)
  assert.match(panel, /current\.discussion && dialog\.channelId \? window\.morse\.takeOutOfDiscussion\(accountUid, \{ channelId: dialog\.channelId, uid: member\.uid \}\) : window\.morse\.removeGroupMember\(/)
  assert.match(main, /handle\('take-out-of-discussion', \(uid, raw\) => \{\n\s+if \(screenLocked\) throw [^\n]+\n\s+return accounts\.requireActive\(identifier\(uid\)\)\.accountTools\.takeOutOfDiscussion\(discussionRestore\(raw\)\)/)
})
