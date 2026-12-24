import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AccountSession } from '../../src/main/accounts/session'

// 2-18 -13 independent review (11-30 21:3x, finding 1): «연락처에 추가» used the one-time link (useInviteLink, add: true —
// the server marks it used and writes both contacts) before the contacts store said it was not ready; the press then
// failed, and pressing again met a link already used. The store's readiness is asked first, as addChatContact asks it.
test('the link is not used while the contacts list is still loading', async () => {
  const used: string[] = []
  const owner = { closed: false, locked: false,
    accountTools: { useInviteLink: async (token: string) => { used.push(token); return { uid: 'maker', userId: 'maker_id', displayName: 'M', bio: '', photoURL: '' } } },
    contacts: { ready: false, uids: () => new Set<string>(), addFromInvite: async () => ({ outcome: 'added', message: '' }) } }
  const add = (AccountSession.prototype as unknown as { addInviteContact(this: unknown, token: string): Promise<unknown> }).addInviteContact
  await assert.rejects(add.call(owner, 'abcdefghijklmnop'), /연락처 목록을 불러온 뒤 다시 선택해 주세요/)
  assert.deepEqual(used, [])
  owner.contacts.ready = true
  await add.call(owner, 'abcdefghijklmnop')
  assert.deepEqual(used, ['abcdefghijklmnop'])
})
