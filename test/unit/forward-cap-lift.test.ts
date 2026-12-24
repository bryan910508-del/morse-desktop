import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { forwardRequest, maxForwardTargets } from '../../src/shared/forward'
import { forwardBatchRequest, maxForwardMessages } from '../../src/shared/forward-batch'
import { forwardSheetScheduleRequest } from '../../src/shared/forward-sheet'
import { inquiryForwardRequest } from '../../src/shared/channel-inquiries'
import { maxChannelForwardTargets } from '../../src/shared/channel-share'
import { maxQueuedMessages } from '../../src/shared/delivery'

// #2 상한 풂 (handoff/analysis-forward-limit-1126.md §4 · §7, user «권장대로» 11-26 23:08; deep queue 11-27 day Desktop 2): a
// message forward chooses chats with no bound of its own, as Telegram does (tdesktop ShareBox::Inner::changePeerCheckState
// takes every chat checked, boxes/share_box.cpp:1593-1600 @42f8a36d4), and the server's slow-down paces the sends (FLOOD_WAIT,
// below). The one bound left is the device queue's (delivery.ts maxQueuedMessages, 100 — every chat takes a copy at least),
// so no chat is chosen that could not be queued. Was twenty (review 11-26 09:4x, 0fc1445).
// Review 12-23 (1-21 rejoin, backlog #2): on 1-21 the bound is twenty again — the lift waits for the server's pacing in
// production and lives on the March line, where this file's hundred stands. b0121-forward-cap-as-shipped.
const source = { chatId: 'src1', messageId: 'm1', version: '1700000000:0' }
const chats = (n: number) => Array.from({ length: n }, (_, i) => ({ chatId: `c${i}`, messageId: `n${i}` }))

test('a message forward is bound at twenty on 1-21, within the device queue', () => {
  assert.ok(maxForwardTargets <= maxQueuedMessages)
  assert.equal(maxForwardTargets, 20)
  assert.equal(maxChannelForwardTargets, 20, 'a channel post\'s share: twenty, as 33accb04')
  assert.equal(maxForwardMessages, 10, 'the messages stay ten')
  const forward = readFileSync('src/shared/forward.ts', 'utf8')
  assert.match(forward, /export const maxForwardTargets = Math\.min\(20, maxQueuedMessages\)/)
  assert.match(forward, /share_box\.cpp:1593-1600/)
})

test('one message: twenty chats taken, the twenty-first refused with the number', () => {
  assert.equal(forwardRequest({ id: 'op1', source, targets: chats(20) }).targets.length, 20)
  assert.throws(() => forwardRequest({ id: 'op1', source, targets: chats(21) }), /20개 이내/)
})

test('several messages: twenty chats taken, the next refused naming both numbers; their product within the queue', () => {
  const one = [source]
  const targets = (n: number, per = 1) => Array.from({ length: n }, (_, i) => ({ chatId: `c${i}`, messageIds: Array.from({ length: per }, (_, j) => `a${i}_${j}`) }))
  assert.equal(forwardBatchRequest({ id: 'op1', sources: one, targets: targets(20) }).targets.length, 20)
  assert.throws(() => forwardBatchRequest({ id: 'op1', sources: one, targets: targets(21) }), /메시지는 10개, 전달 대상은 20개까지/)
  // Review 12-20 17:2x 1: everything that can be chosen fits — two messages into twenty chats.
  const two = [source, { ...source, messageId: 'm2' }]
  assert.equal(forwardBatchRequest({ id: 'op1', sources: two, targets: targets(20, 2) }).targets.length, 20, 'review 12-20 17:2x 1: everything that can be chosen fits')
})

test('the forward sheet\'s scheduled send and a forward into inquiry rooms take the same', () => {
  const ids = (n: number) => Array.from({ length: n }, (_, i) => `c${i}`)
  const request = (n: number) => ({ id: 'op1', kind: 'scheduled', scheduledAt: 5, silent: false, targets: ids(n), items: { sources: [source] } })
  assert.equal(forwardSheetScheduleRequest(request(20)).targets.length, 20)
  assert.throws(() => forwardSheetScheduleRequest(request(21)), /20개 이내/)
  const rooms = (n: number) => Array.from({ length: n }, (_, i) => `ch${i}_sub1`)
  assert.equal(inquiryForwardRequest({ id: 'op1', source, inquiryIds: rooms(20) }).inquiryIds.length, 20)
  assert.throws(() => inquiryForwardRequest({ id: 'op1', source, inquiryIds: rooms(21) }), /20개 이내/)
})

test('the share box counts by the constant, and the words carry the numbers in en and ru', () => {
  const box = readFileSync('src/renderer/src/boxes/share-box.tsx', 'utf8')
  assert.equal(box.match(/chosen < maxForwardTargets \?/g)?.length, 2, 'a chat and a room')
  // No count written in its words or rows (an icon's size of 20 is not one).
  assert.doesNotMatch(box, /\((10|20)\) chats|chosen (<|>=) (10|20)\b/)
  const key = '메시지는 {0}개, 전달 대상은 {1}개까지 선택해 주세요.'
  for (const language of ['en', 'ru']) {
    const words = JSON.parse(readFileSync(`src/shared/i18n/${language}.json`, 'utf8')) as Record<string, string>
    assert.match(words[key] ?? '', /\{0\}[^]*\{1\}/, language)
  }
})

// The slow-down the server answers with is waited out, and the rest goes on after it (Telegram: mtproto's FLOOD_WAIT sendAt,
// mtproto/mtp_instance.cpp:1625-1634 @42f8a36d4): the copy goes back to the queue as it was, under its id, not as a failed
// try; nothing of the account goes before then; and at the slot a message the person wrote goes before a forward's copies.
test('a slow-down is waited out and the forward goes on, a written message first', () => {
  const outbox = readFileSync('src/main/messaging/outbox.ts', 'utf8')
  assert.match(outbox, /\} else if \(error instanceof FloodWaited\) \{[\s\S]*?kind: 'release-unemitted', id: intent\.id[\s\S]*?this\.retryAt\.set\(intent\.id, \{ at: Date\.now\(\) \+ error\.waitMs[\s\S]*?this\.floodUntil = Math\.max\(this\.floodUntil, Date\.now\(\) \+ error\.waitMs\)/)
  assert.match(outbox, /export function nextIntent\(/)
})
