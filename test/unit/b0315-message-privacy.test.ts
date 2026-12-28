import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { messagePrivacyValue } from '../../src/shared/account-tools'
import { deliveryReason, definiteRejections, retryableRejections, sendRefusalFinal } from '../../src/main/messaging/text-identity'
import { uploadRefusalOf } from '../../src/main/network/media-upload-api'
import { MorseCallableFailure } from '../../src/main/network/morse-callable'

// Backlog #173 Desktop (review 12-03 10:3x; contracts/message-privacy.md, default «모든 사람» decided by the user 10:3x):
// who may start a 1:1 with this account — users/{uid}.privacy.messages = {mode: 'everybody' | 'contacts'}, written only
// through syncPrivacySettings' messagesPrivacy (tdesktop settings_privacy_security.cpp:912 → EditMessagesPrivacyBox; the
// paid branch left out). The server judges a new 1:1 only (acceptMessage · prepareMorseChatMedia, readNewPeer) and
// refuses with reason MESSAGE_PRIVACY. The server is not out yet: these tests answer as it will.
test('M-1 my rule: «내 연락처» only when so stored, else «모든 사람» (the decided default)', () => {
  assert.equal(messagePrivacyValue('contacts'), 'contacts')
  assert.equal(messagePrivacyValue('everybody'), 'everybody')
  assert.equal(messagePrivacyValue(undefined), 'everybody')
  assert.equal(messagePrivacyValue('nobody'), 'everybody')
})

test('M-2 a first message refused by the rule: final, said so, never sent again by itself', () => {
  assert.equal(definiteRejections.has('MESSAGE_PRIVACY'), true)
  assert.equal(retryableRejections.has('MESSAGE_PRIVACY'), false)
  assert.equal(sendRefusalFinal('MESSAGE_PRIVACY'), true)
  assert.equal(deliveryReason('MESSAGE_PRIVACY'), '이 사람은 연락처에 있는 사람에게서만 새 메시지를 받아요.')
})

test('M-3 a first media refused by the rule (prepareMorseChatMedia, answered as the server will) says the same', () => {
  assert.equal(uploadRefusalOf(new MorseCallableFailure('answered', 'PERMISSION_DENIED', 'MESSAGE_PRIVACY')), 'MESSAGE_PRIVACY')
  assert.equal(uploadRefusalOf(new MorseCallableFailure('answered', 'PERMISSION_DENIED', '')), 'upload-permission')
  assert.equal(uploadRefusalOf(new MorseCallableFailure('not-sent', 'UNAVAILABLE')), 'upload-network')
  assert.equal(uploadRefusalOf(new Error('x')), 'upload-network')
  assert.equal(deliveryReason('MESSAGE_PRIVACY'), deliveryReason(uploadRefusalOf(new MorseCallableFailure('answered', 'PERMISSION_DENIED', 'MESSAGE_PRIVACY'))))
})

test('M-4 wired: the switch, my rule read and saved, the row only while the server keeps the rule', () => {
  assert.match(readFileSync('src/main/api/feature-switch.ts', 'utf8'), /message_privacy: 'messagePrivacy'/)
  const tools = readFileSync('src/main/api/account-tools.ts', 'utf8')
  assert.match(tools, /messagePrivacyValue\(privacy\.messages\?\.mapValue\?\.fields\?\.mode\?\.stringValue\)/)
  assert.match(tools, /this\.call\('syncPrivacySettings', \{ messagesPrivacy: \{ mode: value \} \}\)/)
  const main = readFileSync('src/main/index.ts', 'utf8')
  assert.match(main, /handle\('set-message-privacy', \(uid, value\) => \{/)
  assert.match(main, /handle\('message-privacy-on', uid => /)
  const settings = readFileSync('src/renderer/src/settings/settings-box.tsx', 'utf8')
  assert.match(settings, /\n    <Entry icon=\{<MessageSquare size=\{20\} \/>\} label=\{tr\('메시지'\)\} detail=\{messageRule \?\? /)
  assert.match(readFileSync('src/main/network/media-upload-api.ts', 'utf8'), /const reason = uploadRefusalOf\(error\)[\s\S]{0,700}throw new UploadFailure\(reason, callableWaitMs\(error\)\)/)
})
