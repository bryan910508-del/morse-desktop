import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { deleteOwnAccount } from '../../src/main/api/account-deletion'
import { AccountToolsApi } from '../../src/main/api/account-tools'
import { MorseCallableFailure } from '../../src/main/network/morse-callable'

// #829: the server deletes an account in steps and works for up to 120 seconds. The app gave up after 65 and said «결과를 확인하지 못했습니다» for three
// seconds — with the channels gone, or all of it. Now it waits longer, and without a clear answer says in a window what may have happened.
const remove = (send: () => Promise<Record<string, unknown>>) => deleteOwnAccount('u1', null, async () => null, send)

test('no clear answer is «it may have begun», never «failed»', async () => {
  for (const send of [async () => { throw new MorseCallableFailure('unknown', 'INTERNAL') }, async () => { throw new MorseCallableFailure('unknown', 'UNKNOWN', '', 'TimeoutError') }, async () => ({ ok: true })]) {
    const outcome = await remove(send)
    assert.equal(outcome.ok, false); assert.equal(!outcome.ok && outcome.reason, 'unsure')
    assert.match(outcome.ok ? '' : outcome.message, /이미 시작돼 채널이나 정보 일부가 지워졌을 수 있어요[\s\S]*회원 탈퇴를 다시 눌러 주세요/)
  }
  await assert.rejects(remove(async () => { throw new MorseCallableFailure('not-sent', 'UNAVAILABLE') }), /연결을 확인한 뒤 다시 시도해 주세요/)
  await assert.rejects(remove(async () => { throw new MorseCallableFailure('answered', 'PERMISSION_DENIED') }), /^Error: 계정을 삭제하지 못했습니다\.$/)
})

test('it waits longer than the server works, and nothing else does', async () => {
  const waits: Record<string, number> = {}, real = AbortSignal.timeout
  AbortSignal.timeout = ((ms: number) => { waits[name] = Math.max(waits[name] ?? 0, ms); return new AbortController().signal }) as typeof AbortSignal.timeout
  let name = ''
  try {
    const auth = { signal: new AbortController().signal, storageScope: 's:1', authorize: async () => { throw new Error('stop here') } }
    const tools = new AccountToolsApi('u1', auth as never, () => {})
    name = 'delete'; await tools.deleteAccount(null, async () => null).catch(() => {})
    name = 'other'; await tools.createInviteLink().catch(() => {})
  } finally { AbortSignal.timeout = real }
  assert.deepEqual(waits, { delete: 130000, other: 65000 })
})

test('it is said in a window', () => {
  assert.match(readFileSync('src/renderer/src/settings/security-boxes.tsx', 'utf8'), /if \(outcome\.reason === 'unsure'\) \{ informBox\(\{ title: tr\('회원 탈퇴'\), text: outcome\.message \}\); return \}/)
})
