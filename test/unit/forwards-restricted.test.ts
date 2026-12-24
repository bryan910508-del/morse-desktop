import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { committedSendAck, ServerRejection } from '../../src/main/network/contracts'
import { definiteRejections, deliveryReason, retryableRejections } from '../../src/main/messaging/text-identity'

// Review 11-27 10:4x ② (server dbfd4943 · talky 651771d, reports/server/2026-11-27-private-channel-guard.md §7 덧): a forward
// whose original is a private channel's post is refused — FORWARDS_RESTRICTED in the socket's and sendMorseMessage's answer
// ({ok: false, error: 'FORWARDS_RESTRICTED'}, morse-message-authority.js SEND_ERRORS). It is about the message itself, so
// it ends the send as iOS ends it (MorsePendingOutgoingSendQueue.swift:822-826 beginTerminalRejectionResolution): the row
// fails, told why, and is not sent again by itself. Before, it was in no set — backoff and «uncertain», over and over.
test('FORWARDS_RESTRICTED ends the send it answers, told why, and is not tried again by itself', () => {
  assert.ok(definiteRejections.has('FORWARDS_RESTRICTED'))
  assert.ok(!retryableRejections.has('FORWARDS_RESTRICTED'), 'a press does not make it go')
  assert.equal(deliveryReason('FORWARDS_RESTRICTED'), '비공개 채널의 게시물은 전달할 수 없습니다.')
  for (const [file, words] of [['src/shared/i18n/en.json', "Posts from a private channel can't be forwarded."], ['src/shared/i18n/ru.json', 'Посты из закрытого канала нельзя пересылать.']] as const)
    assert.equal((JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>)['비공개 채널의 게시물은 전달할 수 없습니다.'], words, file)
})

test('the socket\'s and the callable\'s answer reaches the outbox as that refusal', () => {
  const wire = { id: 'm1', chatId: 'c1', senderId: 'me', type: 'text', text: 'hi', isSilent: false, isEncrypted: false, protocolVersion: 3 } as never
  let caught: unknown
  try { committedSendAck({ ok: false, error: 'FORWARDS_RESTRICTED' }, wire) } catch (error) { caught = error }
  assert.ok(caught instanceof ServerRejection)
  assert.equal(caught.reason, 'FORWARDS_RESTRICTED')
  // The fallback callable answers through the same reader (send-fallback.ts committedSendAck), so one list covers both.
  assert.match(readFileSync('src/main/messaging/send-fallback.ts', 'utf8'), /ack = committedSendAck\(await callable\('sendMorseMessage'/)
})
