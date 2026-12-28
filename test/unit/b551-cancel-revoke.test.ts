import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { cancelPlan, revokeCancelledSend, type CancelledSendReader } from '../../src/main/messaging/outbox'
import type { FirestoreDocument } from '../../src/main/network/firestore-rpc'

// #551 (the user 12-22 «권장대로해라», review 21:3x «✕ 와 메뉴 «전송 취소» 둘 다»; TI ChatMessageInteractiveFileNode.swift:378-379,
// iOS f2af11251): cancelling a message on its way stops its upload and takes it away from everyone. One whose send has
// gone out (claimed: 'uncertain') may be on the server, so it is revoked there — the revokedForAll marker, which makes
// the socket server refuse a late send (talky-server acceptMessage → MESSAGE_REVOKED), and the message deleted if the
// server already has it. One that never went out leaves this device only, as before. The ✕ still asks, as tdesktop's
// cancelUploadLayer does, in words that say what happens.
const documents = 'projects/talky-a38c3/databases/(default)/documents'
const doc = (senderId: string, name = `${documents}/chats/c1/messages/m1`): FirestoreDocument =>
  ({ name, fields: { senderId: { stringValue: senderId } }, updateTime: '2026-12-22T12:00:00Z' }) as unknown as FirestoreDocument

function reader(script: { marker?: boolean; reads: (FirestoreDocument | null)[] }) {
  const calls: string[] = []
  const fake: CancelledSendReader = {
    async getDocument(path) {
      if (path.endsWith('/revokedForAll/m1')) { calls.push('read marker'); return script.marker ? doc('me', path) : null }
      calls.push('read message'); return script.reads.shift() ?? null
    },
    async revokeSend(chatId, messageId, uid, message) { calls.push(`revoke ${chatId}/${messageId} by ${uid}${message ? ' + delete' : ''}`) },
    async deleteMessages(chatId, docs, uid, tombstone) { calls.push(`delete ${docs.length} tombstone=${tombstone}`) },
    query: (async () => []) as never, async deleteHeld() { calls.push('delete held') },
  }
  return { fake, calls }
}

test('#551 a cancel stops the upload; only a send that went out is revoked on the server', () => {
  assert.deepEqual(cancelPlan({ uploading: false, state: 'queued' }), { removeRow: true, abortUpload: false, revoke: false })
  assert.deepEqual(cancelPlan({ uploading: true, state: 'uploading' }), { removeRow: true, abortUpload: true, revoke: false })
  assert.deepEqual(cancelPlan({ uploading: false, state: 'upload-failed' }), { removeRow: true, abortUpload: false, revoke: false })
  assert.deepEqual(cancelPlan({ uploading: false, state: 'uncertain' }), { removeRow: true, abortUpload: false, revoke: true })
})

test('#551 not on the server yet: the marker alone, read once more, nothing late', async () => {
  const { fake, calls } = reader({ reads: [null, null] })
  await revokeCancelledSend(fake, 'c1', 'm1', 'me', new AbortController().signal)
  assert.deepEqual(calls, ['read marker', 'read message', 'revoke c1/m1 by me', 'read message'])
})

test('#551 already on the server: the marker and the delete in one commit', async () => {
  const { fake, calls } = reader({ reads: [doc('me'), null] })
  await revokeCancelledSend(fake, 'c1', 'm1', 'me', new AbortController().signal)
  assert.deepEqual(calls, ['read marker', 'read message', 'revoke c1/m1 by me + delete', 'read message'])
})

test('#551 taken by the server just before the marker: read again and deleted under the marker already there', async () => {
  const late = reader({ reads: [null, doc('me')] })
  await revokeCancelledSend(late.fake, 'c1', 'm1', 'me', new AbortController().signal)
  assert.deepEqual(late.calls, ['read marker', 'read message', 'revoke c1/m1 by me', 'read message', 'delete 1 tombstone=false'])
  // A second try after a lost answer: the marker is there, so only the message goes.
  const again = reader({ marker: true, reads: [doc('me'), null] })
  await revokeCancelledSend(again.fake, 'c1', 'm1', 'me', new AbortController().signal)
  assert.deepEqual(again.calls, ['read marker', 'read message', 'delete 1 tombstone=false', 'read message'])
})

test('#551 a document under the id that is not this account\'s is never deleted', async () => {
  const { fake, calls } = reader({ reads: [doc('someone'), doc('someone')] })
  await revokeCancelledSend(fake, 'c1', 'm1', 'me', new AbortController().signal)
  assert.deepEqual(calls, ['read marker', 'read message', 'revoke c1/m1 by me', 'read message'])
})

test('#551 the outbox keeps a revoked row until the server has it, out of the list and safe from a late answer', () => {
  const outbox = readFileSync('src/main/messaging/outbox.ts', 'utf8')
  assert.match(outbox, /const plan = cancelPlan\(\{ uploading: this\.uploads\.get\(id\)\?\.chatId === chatId, state: row\.state \}\)/)
  // Review 12-22 23:5x ③: decided in the worker (b551b-cancel-claim-race).
  assert.match(outbox, /await this\.store\(\{ kind: 'cancel', id \}, validate\)/)
  assert.match(outbox, /const revoking = await this\.store<\{ id: string; chatId: string \}\[\]>\(\{ kind: 'revoke-list' \}\)/)
  assert.match(outbox, /await revokeCancelledSend\(reader, row\.chatId, row\.id, this\.uid, signal\)\n\s+await this\.store\(\{ kind: 'revoke-done', id: row\.id \}\)/)
  const worker = readFileSync('src/main/storage/delivery-worker.ts', 'utf8')
  assert.match(worker, /case 'revoke':[\s\S]*?UPDATE intents SET state='revoking',wire=NULL,upload=NULL,source=NULL,reason='' WHERE id=\? AND wire IS NOT NULL/)
  assert.match(worker, /case 'revoke-list': return \(db\.prepare\("SELECT id,chat_id FROM intents WHERE state='revoking' ORDER BY sequence"\)/)
  assert.match(worker, /case 'revoke-done': db\.prepare\("UPDATE intents SET state='discarded' WHERE id=\? AND state='revoking'"\)/)
  assert.match(worker, /UPDATE intents SET state=\?,wire=NULL,upload=NULL,source=NULL,reason=\? WHERE id=\? AND state<>'revoking'/, 'a late answer never ends a revoke')
})

test('#551 the server write: the marker made only if absent, with the delete when the message is there', () => {
  const rpc = readFileSync('src/main/network/firestore-rpc.ts', 'utf8')
  assert.match(rpc, /async revokeSend\(chatId: string, messageId: string, uid: string, message: FirestoreDocument \| null, signal: AbortSignal\): Promise<void> \{[\s\S]*?revokedForAll\/\$\{messageId\}[\s\S]*?currentDocument: \{ exists: false \}[\s\S]*?\.\.\.\(message \? \[\{ delete: message\.name, currentDocument: \{ updateTime: message\.updateTime \} \}\] : \[\]\)/)
})

test('#551 the ✕ asks in words that say what happens', () => {
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(widget, /void confirmBox\(\{ text: tr\('전송을 취소하고 모두에게서 지울까요\?'\), confirm: tr\('전송 취소'\), cancel: tr\('계속 올리기'\) \}\)/)
  for (const file of ['src/shared/i18n/en.json', 'src/shared/i18n/ru.json']) {
    const words = JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>
    for (const key of ['전송을 취소하고 모두에게서 지울까요?', '전송 취소', '계속 올리기']) assert.ok(words[key], `${file}: ${key}`)
  }
})
