import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { AccountSession } from '../../src/main/accounts/session'
import * as contacts from '../../src/main/accounts/contacts'

// Review 11-30 15:3x ③ (the server's security pass): «연락처에 추가» in the invite box looked its maker up by public Morse ID
// (showAddContactBox → contact-lookup.ts lookupUserByTalkyId), which hides a private account — so a private account's
// invite could not be added. iOS adds the person the link answered with (InviteAcceptView addAsFriend → AppState.addContact,
// AppState.swift:6456), as Android does (AccountContactsController.kt:453-465): the contact is written from the link's
// answer, after the link is used (add: true).
test('③-a the invite\'s maker is added from the link\'s answer, not looked up by ID', async () => {
  const proto = AccountSession.prototype as unknown as { addInviteContact?(this: unknown, link: string): Promise<{ outcome: string }> }
  assert.equal(typeof proto.addInviteContact, 'function', 'addInviteContact')
  const used: string[] = [], added: unknown[] = []
  const owner = {
    closed: false, locked: false,
    accountTools: { useInviteLink: async (token: string) => { used.push(token); return { uid: 'maker', userId: 'maker_id', displayName: '', bio: '', photoURL: 'https://p/x.jpg' } } },
    contacts: { ready: true, uids: () => new Set<string>(), addFromInvite: async (fields: unknown) => { added.push(fields); return { outcome: 'added', message: '' } } }
  }
  assert.equal((await proto.addInviteContact!.call(owner, 'abcdefghijklmnop')).outcome, 'added')
  assert.deepEqual(used, ['abcdefghijklmnop'])
  assert.deepEqual(added, [{ uid: 'maker', userId: 'maker_id', displayName: 'maker_id', photoURL: 'https://p/x.jpg' }], 'a maker with no name is named by their ID')
  const store = (contacts as unknown as Record<string, { prototype: Record<string, unknown> } | undefined>)
  assert.ok(Object.values(store).some(value => typeof value?.prototype?.addFromInvite === 'function'), 'the contacts store adds from an invite')
})

test('③-b the box adds through the link; main\'s handler and the bridge carry it', () => {
  const box = readFileSync('src/renderer/src/boxes/invite-box.tsx', 'utf8')
  assert.match(box, /const result = await window\.morse\.addInviteContact\(accountUid, checked\)/)
  assert.doesNotMatch(box, /showAddContactBox/)
  assert.match(readFileSync('src/main/index.ts', 'utf8'), /handle\('add-invite-contact', \(uid, raw\) => \{\n\s*if \(screenLocked\) throw new Error\(tr\('화면 잠금을 해제해 주세요\.'\)\)\n\s*return accounts\.requireActive\(identifier\(uid\)\)\.addInviteContact\(inviteToken\(raw\)\)/)
  assert.match(readFileSync('src/preload/index.ts', 'utf8'), /addInviteContact: \(uid, link\) => ipcRenderer\.invoke\('morse:add-invite-contact', uid, link\)/)
  assert.match(readFileSync('src/shared/model.ts', 'utf8'), /addInviteContact\(accountUid: string, link: string\): Promise<ParticipantAddResult>/)
})
