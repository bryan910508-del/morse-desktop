import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { blockedPeerOf } from '../../src/shared/account-tools'

// backlog #190 (review 12-06 10:0x ②) @42f8a36d4: a person this account blocked is still a chat one can open. tdesktop's blocked
// list opens the person's history on a row's click (settings_privacy_controllers.cpp:382-388 BlockedBoxController::rowClicked →
// showPeerHistory), and the history's field is then «차단 해제» (history_widget.cpp:4299-4300 isBlocked → _unblock). Morse refused
// the profile's «메시지 보내기» for them and its blocked list opened nothing.
test('G190-1 a row of the blocked list opens that person\'s chat, the layers closed', () => {
  const box = readFileSync('src/renderer/src/settings/security-boxes.tsx', 'utf8')
  assert.match(box, /import \{ openContactChat \} from '\.\.\/app\/contacts'/)
  assert.match(box, /function BlockedUsersBox[\s\S]*?close\(\); controller\.closeAllLayers\(\); void openContactChat\(accountUid, user\.uid\)/)
})

test('G190-2 the profile\'s «메시지 보내기» opens the chat with a blocked person too', () => {
  const panel = readFileSync('src/renderer/src/info/info-panel.tsx', 'utf8')
  const start = panel.slice(panel.indexOf('async function startChat'), panel.indexOf('async function addContact'))
  assert.match(start, /controller\.openChat\(await window\.morse\.startContactChat\(accountUid, requestId\)\)/)
  assert.doesNotMatch(start, /if \(blocked\)/)
})

test('G190-3 the opened chat\'s field is «차단 해제» — a new 1:1 not made yet too', () => {
  assert.equal(blockedPeerOf(null, 'me', ['you'], 'you'), 'you')
  assert.equal(blockedPeerOf({ kind: 'direct', participantUids: ['me', 'you'] }, 'me', ['you']), 'you')
  const compose = readFileSync('src/renderer/src/history/compose.tsx', 'utf8')
  assert.match(compose, /const blockedPeer = blockedPeerOf\(dialog, accountUid, useBlockedUids\(accountUid\), pendingPeer\)/)
})
