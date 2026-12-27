import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { contactJoinedWrite } from '../../src/main/network/reaction-settings-write'
import { contactJoinedMutedOf } from '../../src/main/messaging/reaction-notifications'

// Backlog #113 ② (review 11-29 18:3x; contracts/invite-mutual-contact.md §3): the phones' «… joined by your invite»
// notice (inviteJoined) is turned off by users/{uid}/settings/notify.contactJoined = {muted} — on when nothing is stored,
// as Telegram-Android's «Contact joined» (EnableContactJoined, default on; NotificationsSettingsActivity.java:210 events
// section, :670-678 contactJoinedRow). Desktop shows it on its notification page beside «반응» and writes it the way the
// reaction settings are written (B545: one commit, an update mask of that field alone, no transaction).
test('the write is that field alone, in the notify document', () => {
  const write = contactJoinedWrite('u1', true) as { update: { name: string; fields: Record<string, unknown> }; updateMask: { fieldPaths: string[] } }
  assert.match(write.update.name, /\/documents\/users\/u1\/settings\/notify$/)
  assert.deepEqual(write.update.fields, { contactJoined: { mapValue: { fields: { muted: { booleanValue: true } } } } })
  assert.deepEqual(write.updateMask.fieldPaths, ['contactJoined.muted'])
})

test('nothing stored is on (not muted); only muted: true is off', () => {
  assert.equal(contactJoinedMutedOf(null), false)
  assert.equal(contactJoinedMutedOf({ name: 'x', fields: { reactions: { mapValue: { fields: {} } } } } as never), false)
  assert.equal(contactJoinedMutedOf({ name: 'x', fields: { contactJoined: { mapValue: { fields: { muted: { booleanValue: true } } } } } } as never), true)
  assert.equal(contactJoinedMutedOf({ name: 'x', fields: { contactJoined: { mapValue: { fields: { muted: { booleanValue: false } } } } } } as never), false)
})

test('wired: one commit path for both settings; the page\'s switch; main\'s two handlers', () => {
  const write = readFileSync('src/main/network/reaction-settings-write.ts', 'utf8')
  assert.equal(write.match(/client\.commit\(/g)?.length, 1, 'one commit, shared by the reaction and the invite settings')
  const page = readFileSync('src/renderer/src/settings/settings-box.tsx', 'utf8')
  assert.match(page, /<Toggle label=\{tr\('내 초대로 친구가 됐을 때'\)\}/)
  const main = readFileSync('src/main/index.ts', 'utf8')
  assert.match(main, /handle\('contact-joined-muted', uid => \{/)
  assert.match(main, /handle\('set-contact-joined-muted', \(uid, value\) => \{/)
})
