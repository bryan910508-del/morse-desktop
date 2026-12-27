import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { AccountToolsApi } from '../../src/main/api/account-tools'
import { MorseCallableFailure, callableAnswer } from '../../src/main/network/morse-callable'

// Review 11-30 21:0x A (#110 → #111 pulled into 1-21): checkInviteLink first comes with the 1-19 server (a7cc2c73). Should a
// new app meet a server without it, the call fails — the function host's 404 page (not JSON) or an answered NOT_FOUND — and
// the app says the link can't be opened and never falls back to useInviteLink, which would spend a one-time link
// (contracts/invite-check.md §57-58, «정함 (권함)»). tdesktop likewise shows an unknown method's failure as an error.
// 12-24 (review 02:18 ①): 0.241.63 comes out before that server, so every link would fail in it. Over the function host's own
// page — which no answer of the function can be — the link is used as it is opened, as 0.241.61 did; the same was decided for
// Android 1.0.41 (invite-check.md 12-23 17:5x 덧): the page remembers it was used, and adding does not use it again.
const maker = { creatorId: 'maker', creatorUserId: 'maker_id', displayName: '만든이', bio: '', photoURL: '' }
type Links = { checkInviteLink(token: string): Promise<unknown>; useInviteLink(token: string): Promise<unknown> }
function api(answers: Record<string, () => unknown>) {
  const calls: [string, unknown][] = []
  const owner = Object.assign(Object.create(AccountToolsApi.prototype), { uid: 'me', usedInvite: null,
    call: async (name: string, data: unknown) => { calls.push([name, data]); return answers[name]!() } }) as Links
  return { owner, calls }
}
const page404 = () => callableAnswer(false, '<html><body>Page not found</body></html>', 404)
// #839: each refusal has its own words (invite-failure.ts); a page that is not the function's is a connection cut off.
const refused = (words: RegExp) => (error: Error) => !(error instanceof MorseCallableFailure) && words.test(error.message)
const cutOff = /^연결이 끊겨 초대 링크를 열지 못했어요/
const token = 'abcdefghijklmnop'

test('A-1 a server without checkInviteLink: the link is used once as it opens, and adding its maker does not use it again', async () => {
  const { owner, calls } = api({ checkInviteLink: page404, useInviteLink: () => maker })
  const shown = await owner.checkInviteLink(token)
  assert.deepEqual(calls, [['checkInviteLink', { token }], ['useInviteLink', { token }]], 'as 0.241.61: no add')
  assert.deepEqual(await owner.checkInviteLink(token), shown, 'opened again: a one-time link would be refused')
  assert.deepEqual(await owner.useInviteLink(token), shown, '«연락처에 추가»')
  assert.equal(calls.filter(([name]) => name === 'useInviteLink').length, 1)
  await owner.useInviteLink('ponmlkjihgfedcba')
  assert.deepEqual(calls.at(-1), ['useInviteLink', { token: 'ponmlkjihgfedcba', add: true }], 'another link is used as before')
})

test('A-2 a link the function does not find, or a page that is not a 404: an error, and the link is not used', async () => {
  for (const [answer, words] of [[() => callableAnswer(false, JSON.stringify({ error: { status: 'NOT_FOUND', message: 'not found' } }), 404), /^초대 링크를 찾을 수 없어요/],
    [() => callableAnswer(false, '<html><body>Bad gateway</body></html>', 502), cutOff], [() => callableAnswer(true, '<html>sign in to this network</html>', 200), cutOff]] as const) {
    const { owner, calls } = api({ checkInviteLink: answer, useInviteLink: () => maker })
    await assert.rejects(owner.checkInviteLink(token), refused(words))
    assert.deepEqual(calls.map(([name]) => name), ['checkInviteLink'], 'no useInviteLink after the check fails')
  }
})

test('A-4 a link such a server refuses is an error, and is asked again', async () => {
  const { owner, calls } = api({ checkInviteLink: page404, useInviteLink: () => { throw new MorseCallableFailure('answered', 'ALREADY_EXISTS', '') } })
  await assert.rejects(owner.checkInviteLink(token), refused(/^이미 쓴 초대 링크예요/))
  await assert.rejects(owner.checkInviteLink(token), refused(/^이미 쓴 초대 링크예요/))
  assert.equal(calls.length, 4)
})

test('A-3 the box opens a link by checking only; it adds only from «연락처에 추가»', () => {
  const box = readFileSync('src/renderer/src/boxes/invite-box.tsx', 'utf8')
  assert.match(box, /setCreator\(await window\.morse\.checkInviteLink\(accountUid, input\)\)/)
  assert.doesNotMatch(box, /useInviteLink/)
  assert.equal(box.match(/window\.morse\.addInviteContact\(/g)?.length, 1)
})
