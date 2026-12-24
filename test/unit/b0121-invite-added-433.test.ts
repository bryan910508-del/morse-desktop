import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AccountSession } from '../../src/main/accounts/session'
import { ContactsSession } from '../../src/main/accounts/contacts'

// #433 (review 12-20 17:2x; reports/server/2026-12-20-0121-app-conformance.md 1-B): the 1-19 server makes the contact itself as the link is used
// (useInviteLink, add: true), so this device's own write finds it there — and a person added for the first time was told «이미 저장된 연락처입니다…».
// Whether they were a contact is what this device's list said before the link was used.
async function add(before: string[], outcome: 'added' | 'exists'): Promise<{ outcome: string; message: string }> {
  const store = Object.create(ContactsSession.prototype) as Record<string, unknown>
  Object.assign(store, { uid: 'me', auth: { signal: new AbortController().signal }, status: 'ready', items: new Map(before.map(uid => [uid, {}])), closed: false, locked: false,
    openReader: () => ({ addContact: async () => outcome, close() {} }) })
  const owner = { closed: false, locked: false, contacts: store, accountTools: { useInviteLink: async () => {
    // The server's contact reaches the list before the answer does.
    (store.items as Map<string, unknown>).set('maker', {}); return { uid: 'maker', userId: 'maker_id', displayName: 'M', bio: '', photoURL: '' } } } }
  return (AccountSession.prototype as unknown as { addInviteContact(this: unknown, token: string): Promise<{ outcome: string; message: string }> }).addInviteContact.call(owner, 'abcdefghijklmnop')
}

test('#433 a person added by a link for the first time is told so, though the server had made the contact', async () => {
  assert.match((await add([], 'exists')).message, /내 연락처에 추가했습니다\./)
})
test('#433 one already a contact is told that, and an older server\'s first add stays as it was', async () => {
  assert.match((await add(['maker'], 'exists')).message, /이미 저장된 연락처입니다/); assert.match((await add([], 'added')).message, /내 연락처에 추가했습니다\./)
})
