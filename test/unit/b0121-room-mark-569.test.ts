import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { FirestoreReader } from '../../src/main/network/firestore-rpc'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'
import * as selfProfile from '../../src/main/accounts/self-profile'
import * as accountTools from '../../src/shared/account-tools'
import type { PrivacyRule } from '../../src/shared/account-tools'

// #569 (the review's privacy sweep 12-23, desktop7): an open room told everyone in it «in this room» (chats/{id}/watchers/{me}.enteredAt), also a
// person this account hides its last seen from, or blocked. The mark follows «마지막 접속» now; writing still shows, as in Telegram.
const rule = (mode: PrivacyRule['mode'], extra: Partial<PrivacyRule> = {}): PrivacyRule => ({ mode, alwaysShareWith: [], neverShareWith: [], ...extra })
const contacts = (uid: string): boolean => uid === 'friend'

test('#569 the mark is shown to those the last seen is shown to, and to no one while that is not known', () => {
  const shown = (value: PrivacyRule | null, others: string[], blocked: string[] | null = []): boolean => accountTools.roomMarkShown(value, blocked, others, contacts)
  assert.equal(shown(rule('everybody'), ['stranger']), true)
  assert.equal(shown(rule('contacts'), ['friend']), true)
  assert.equal(shown(rule('contacts'), ['stranger']), false)
  assert.equal(shown(rule('nobody'), ['friend']), false)
  assert.equal(shown(rule('nobody', { alwaysShareWith: ['friend'] }), ['friend']), true)
  assert.equal(shown(rule('everybody', { neverShareWith: ['friend'] }), ['friend']), false)
  assert.equal(shown(rule('everybody'), ['friend'], ['friend']), false, 'blocked')
  assert.equal(shown(null, ['friend']), false); assert.equal(shown(rule('everybody'), ['friend'], null), false)
  assert.equal(shown(rule('contacts'), ['friend', 'stranger']), false, 'a group: everyone in it reads the mark')
  assert.equal(shown(rule('everybody'), ['friend', 'stranger']), true)
})

test('#569 the rule is the one kept with the account, everybody when none is', () => {
  const me = (privacy?: unknown) => ({ name: `${documents}/users/me`, fields: privacy ? { privacy } : {} }) as unknown as FirestoreDocument
  assert.deepEqual(selfProfile.lastSeenRuleOf(me()), rule('everybody'))
  assert.deepEqual(selfProfile.lastSeenRuleOf(me({ mapValue: { fields: { lastSeen: { mapValue: { fields: { mode: { stringValue: 'nobody' }, alwaysShareWith: { arrayValue: { values: [{ stringValue: 'friend' }] } } } } } } } })),
    rule('nobody', { alwaysShareWith: ['friend'] }))
})

type Write = { update?: { name: string; fields: Record<string, unknown> }; delete?: string; updateMask?: { fieldPaths: string[] }; currentDocument?: unknown; updateTransforms?: { fieldPath: string }[] }
test('#569 writing in a room that is not marked shows the writing alone, and leaves nothing behind', async () => {
  const reader = new FirestoreReader({ signal: new AbortController().signal, authorize: async () => ({ idToken: 'token', appCheckToken: 'check' }) } as never), sent: Write[] = []
  ;(reader as unknown as { client: unknown }).client = { close: () => {}, commit: (payload: { writes: Write[] }, _m: unknown, _o: unknown, done: (error: unknown, response: unknown) => void) => {
    sent.push(...payload.writes); done(null, { writeResults: payload.writes.map(() => ({})), commitTime: { seconds: '1', nanos: 0 } }); return { cancel: () => {} } } }
  await reader.setTypingUnmarked('chat1', 'me', true, new AbortController().signal)
  await reader.setTypingUnmarked('chat1', 'me', false, new AbortController().signal)
  const name = `${documents}/chats/chat1/watchers/me`
  assert.deepEqual([sent[0]?.update?.name, sent[0]?.updateMask?.fieldPaths, sent[0]?.currentDocument, sent[0]?.updateTransforms?.map(item => item.fieldPath)], [name, ['uid', 'typing'], undefined, ['typingAt']], 'no enteredAt')
  assert.equal(sent[1]?.delete, name)
  reader.close()
})

test('#569 the session asks before it marks a room, and again when the rule, the contacts or the blocks change', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /summary\.participantUids\.includes\(this\.profile\.uid\) && this\.roomMarkShown\(summary\) \? summary\.id : null/)
  assert.match(session, /const write = this\.roomMarkShown\(selected\) \? reader\.setChatWatcherTyping : reader\.setTypingUnmarked/)
  assert.match(session, /this\.tellOwnProfile\(\); this\.roomMarkChanged\(\); events\.changed\(\)/)
  assert.match(session, /this\.renameDialogs\(\); this\.roomMarkChanged\(\);/)
})

test('#569 leaving a room takes the writing back the way it was shown', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /const write = this\.typedUnmarked \? reader\.setTypingUnmarked : reader\.setChatWatcherTyping/)
  assert.match(session, /if \(this\.contacts\.ready\) this\.markContacts = this\.contacts\.uids\(\)/, 'a reconnect does not take the mark back')
})
