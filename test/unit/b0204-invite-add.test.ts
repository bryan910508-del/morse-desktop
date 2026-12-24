import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { AccountToolsApi } from '../../src/main/api/account-tools'

// Review 11-30 14:0x (2-04, contracts/invite-check.md §3 and its 1-19 addendum, invite-mutual-contact.md 덧): the invite box
// called useInviteLink as soon as a link was opened (invite-box.tsx, its useEffect → open()), which uses a one-time link up
// and — from the 1-19 server — makes both contacts and a notice only with `add: true`. Opening now asks checkInviteLink
// (no write), and «연락처에 추가» uses the link with add: true before the contact is written, as Telegram checks an invite on
// opening and imports it on joining (TA LaunchActivity.java:4883 checkChatInvite · :4989 importChatInvite).
const answer = { success: true, creatorId: 'maker', creatorUserId: 'maker_id', displayName: '만든 이', photoURL: '', bio: '' }
function tools() {
  const calls: unknown[] = []
  const owner = Object.assign(Object.create(AccountToolsApi.prototype), { uid: 'me', call: async (name: string, data: unknown) => { calls.push([name, data]); return answer } })
  return { calls, owner }
}
const proto = AccountToolsApi.prototype as unknown as { checkInviteLink?(this: unknown, token: string): Promise<{ uid: string }>; useInviteLink(this: unknown, token: string): Promise<{ uid: string }> }

test('① opening a link only looks at it; adding uses it with add: true', async () => {
  assert.equal(typeof proto.checkInviteLink, 'function', 'checkInviteLink')
  const { calls, owner } = tools()
  assert.equal((await proto.checkInviteLink!.call(owner, 'abcdefghijklmnop')).uid, 'maker')
  assert.equal((await proto.useInviteLink.call(owner, 'abcdefghijklmnop')).uid, 'maker')
  assert.deepEqual(calls, [['checkInviteLink', { token: 'abcdefghijklmnop' }], ['useInviteLink', { token: 'abcdefghijklmnop', add: true }]])
})

test('② the box checks on opening and uses the link only when «연락처에 추가» is pressed', () => {
  const box = readFileSync('src/renderer/src/boxes/invite-box.tsx', 'utf8')
  assert.match(box, /setCreator\(await window\.morse\.checkInviteLink\(accountUid, input\)\); setChecked\(input\)/)
  assert.doesNotMatch(box, /setCreator\(await window\.morse\.useInviteLink/)
  // 15:3x ③: the use and the contact go in one request (b0204-invite-token).
  assert.match(box, /await window\.morse\.addInviteContact\(accountUid, checked\)/)
  assert.match(readFileSync('src/main/index.ts', 'utf8'), /handle\('check-invite-link', \(uid, raw\) => \{\n\s*if \(screenLocked\) throw new Error\(tr\('화면 잠금을 해제해 주세요\.'\)\)\n\s*return accounts\.requireActive\(identifier\(uid\)\)\.accountTools\.checkInviteLink\(inviteToken\(raw\)\)/)
  assert.match(readFileSync('src/preload/index.ts', 'utf8'), /checkInviteLink: \(uid, link\) => ipcRenderer\.invoke\('morse:check-invite-link', uid, link\)/)
  assert.match(readFileSync('src/shared/model.ts', 'utf8'), /checkInviteLink\(accountUid: string, link: string\): Promise<import\('\.\/account-tools'\)\.InviteCreator>/)
})
