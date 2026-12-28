import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { blockedPeerOf } from '../../src/shared/account-tools'

// Review 11-20 16:1x (after Y1): a 1:1 with a person this account blocked shows a full-width «차단 해제» in the field's place,
// as tdesktop's HistoryWidget does (history_widget.cpp @42f8a36d4: isBlocked :6844-6846 — a user this account blocked;
// :4299-4300 the _unblock button instead of the field; :3454-3458 «UNBLOCK»; :459 → unblockUser()). Here it takes the
// profile's unblock path (setBlocked … false). Inquiry rooms, groups and a person who blocked this account stay as they are.
const compose = readFileSync('src/renderer/src/history/compose.tsx', 'utf8')
const css = readFileSync('src/renderer/src/styles/history.css', 'utf8')
// Self-review 11-20 18:4x: the list is main's listened uids (self-review-y1-unblock.test.ts).
const me = 'me', blocked = ['p1']

test('the blocked person of a 1:1 (and a secret one), and no one in a group, Saved Messages or an unread list', () => {
  assert.equal(blockedPeerOf({ kind: 'direct', participantUids: [me, 'p1'] }, me, blocked), 'p1')
  assert.equal(blockedPeerOf({ kind: 'secret', participantUids: ['p1', me] }, me, blocked), 'p1')
  assert.equal(blockedPeerOf({ kind: 'direct', participantUids: [me, 'p2'] }, me, blocked), null)
  assert.equal(blockedPeerOf({ kind: 'group', participantUids: [me, 'p1', 'p2'] }, me, blocked), null)
  assert.equal(blockedPeerOf({ kind: 'direct', participantUids: [me] }, me, blocked), null)
  assert.equal(blockedPeerOf({ kind: 'direct', participantUids: [me, 'p1'] }, me, null), null)
  assert.equal(blockedPeerOf(null, me, blocked), null)
})

test('the field: «차단 해제» in its place, first of the closed states, taking the profile\'s unblock path', () => {
  assert.match(compose, /blockedPeerOf\(dialog, accountUid, useBlockedUids\(accountUid\), pendingPeer\)/)
  const slot = compose.indexOf('className="compose-unblock"')
  assert.ok(slot > 0, 'the button')
  assert.ok(slot < compose.indexOf('<div className="compose-blocked"'), 'before the other closed states (a secret chat too)')
  assert.match(compose, /: blockedPeer \? <button type="button" className="compose-unblock"/)
  // The hunt of 12-27: a recording under way stays in its bar, with its stop, when the person is blocked on another device meanwhile.
  const order = ["{recording === 'voice' ? <VoiceRecordBar", "recording === 'video' ? <RoundVideoRecorder", 'blockedPeer ? <button', 'blocked ? <div'].map(each => compose.indexOf(each))
  assert.ok(order.every((at, index) => at > (index ? order[index - 1]! : 0)), `the recording first: ${order.join(' ')}`)
  assert.match(compose, /setBlocked\(accountUid, \{ uid: peer, userId: '', displayName: dialog\?\.title \?\? '' \}, false\)/)
  assert.match(compose, /tr\('차단을 해제했습니다\.'\)/)
  assert.match(compose, /tr\('차단을 해제하지 못했습니다\.'\)/)
  assert.match(compose, />\{tr\('차단 해제'\)\}<\/button>/)
  assert.match(compose, /\{!blocked && !blockedPeer && !outgoing\.canCompose/)
})

test('the button is full width and upper case, as tdesktop\'s historyComposeButton', () => {
  const rule = /\.compose-unblock \{([^}]*)\}/.exec(css)?.[1] ?? ''
  assert.match(rule, /width: 100%/)
  assert.match(rule, /text-transform: uppercase/)
})

// Review 11-20 16:2x: a file dragged onto a blocked 1:1's history or pasted into it opens no box either — the same reason
// as Y1 (Morse's server refuses the write), by the same judgment.
test('drop and paste: a blocked 1:1 takes no attachment', () => {
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  // P1 (11-29, hook-order.test.ts): the list is asked on every render, then the chain uses it.
  assert.match(widget, /const blockedUids = useBlockedUids\(accountUid\)\n\s+const canAttach = [^\n]*&& !blockedPeerOf\(dialog, accountUid, blockedUids, pending\?\.peerUid \?\? null\)/)
  assert.match(compose, /const canAttach = [^\n]*&& !blockedPeer( && !startRefused)?\n/)
  assert.match(compose, /const canAttachFiles = [^\n]*&& !blockedPeer( && !startRefused)?\n/)
  assert.match(compose, /if \(!files\.length \|\| !canAttachFiles \|\| editing\) return/)
})
