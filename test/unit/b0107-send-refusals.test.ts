import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as identity from '../../src/main/messaging/text-identity'
import { canForwardMessage } from '../../src/shared/forward'
import type { ChatMessage } from '../../src/shared/model'

// Review 11-30 14:0x (P1, the server's 1-19 review reports/server/2026-11-30-0105-review.md §6): a refusal code Desktop does
// not know — FORWARDS_RESTRICTED from the 1-19 server — was not in definiteRejections (text-identity.ts), so the outbox kept
// the message «uncertain», a minute apart at most without end, and every later message of its room waited behind it
// (holdsBack). tdesktop takes any error answer to a send as that message failed (ApiWrap::sendMessageFail → item->sendFailed(),
// apiwrap.cpp:515-629) and sends again only what the transport says is not an answer: FLOOD_WAIT and code ≥ 500
// (mtproto/mtp_instance.cpp:1584-1640).
const final = (reason: string): boolean => {
  const of = (identity as unknown as { sendRefusalFinal?: (reason: string) => boolean }).sendRefusalFinal
  assert.equal(typeof of, 'function', 'sendRefusalFinal')
  return of!(reason)
}

test('① any code the server answers a send with is final, but the ones that say «not stored, try again»', () => {
  for (const code of ['FORWARDS_RESTRICTED', 'SOME_CODE_FROM_A_LATER_SERVER', 'READ_ONLY_CHAT', 'BLOCKED', 'INVALID_PAYLOAD']) assert.equal(final(code), true, code)
  // PERSIST_FAILED: the server could not store it (morse-send-fallback.js:79, refusedReply for any error not in SEND_ERRORS,
  // morse-message-authority.js:462); REJECTED: an ok:false with no code (contracts.ts committedSendAck); FLOOD_WAIT and
  // RATE_LIMITED: a wait.
  for (const code of ['PERSIST_FAILED', 'REJECTED', 'FLOOD_WAIT', 'RATE_LIMITED']) assert.equal(final(code), false, code)
  const outbox = readFileSync('src/main/messaging/outbox.ts', 'utf8')
  assert.match(outbox, /\} else if \(error instanceof ServerRejection && sendRefusalFinal\(error\.reason\)\) \{/)
})

test('② a forward the server refuses says why (the words 2-04 has, review 11-27 10:4x ②); an unknown refusal says it was not sent', () => {
  assert.equal(identity.deliveryReason('FORWARDS_RESTRICTED'), '비공개 채널의 게시물은 전달할 수 없습니다.')
  assert.equal(identity.deliveryReason('SOME_CODE_FROM_A_LATER_SERVER'), '보내지 못했어요')
  assert.equal(identity.deliveryReason('ack-pending'), '전송 결과를 확인하고 있습니다.', 'the queue\'s own states keep their words')
  for (const file of ['src/shared/i18n/en.json', 'src/shared/i18n/ru.json']) {
    const words = JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>
    assert.ok(words['비공개 채널의 게시물은 전달할 수 없습니다.'], file)
  }
})

// ③ The user's 11-27 «비공개 채널 = 막음 그대로» on the discussion's post copies (chats/{room}/messages/chpost_{postId}): a copy is
// decoded as a channelPost card (firestore-values.ts decodeMessage), which no forward takes, and a non-public channel's
// discussion forwards nothing at all (roomProtected, backlog #80). Holds already — kept so it stays so.
test('③ a channel post copy in a discussion offers no forward', () => {
  const copy = { id: 'chpost_p1', kind: 'channelPost', text: '', serverConfirmed: true, readEligible: true, encrypted: false, system: true, version: '1:0',
    attachments: [], mediaMetadata: null, channelPost: { channelId: 'ch1', postId: 'p1', channelName: '채널' } } as unknown as ChatMessage
  assert.equal(canForwardMessage(copy), false)
  assert.equal(canForwardMessage({ ...copy, kind: 'text', system: false, text: '글' } as ChatMessage, true), false, 'a protected discussion forwards nothing')
})
