import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cancelPlan } from '../../src/main/messaging/outbox'

// B54 (Telegram history.cpp:694-696 cancelLocalItem; Android SendMessagesHelper cancelSendingMessage, 52592b0): a
// message still on its way can always be cancelled — the device's row goes, an upload of it stops, and a send already
// on its way is not recalled (a copy the server kept comes back as the server's message).
// #551 (the user 12-22 «권장대로해라»): a send that has gone out is now revoked on the server (b551-cancel-revoke).
test('cancelling always removes the row and stops only this message\'s upload; a send that went out is revoked', () => {
  assert.deepEqual(cancelPlan({ uploading: false, state: 'queued' }), { removeRow: true, abortUpload: false, revoke: false })
  assert.deepEqual(cancelPlan({ uploading: true, state: 'uploading' }), { removeRow: true, abortUpload: true, revoke: false })
  assert.deepEqual(cancelPlan({ uploading: false, state: 'uncertain' }), { removeRow: true, abortUpload: false, revoke: true })
})
