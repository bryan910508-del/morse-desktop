import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as share from '../../src/shared/channel-share'
import { maxForwardTargets } from '../../src/shared/forward'

// Review 11-25 11:4x (reports/desktop/2026-11-25-plan-share-picker-limit.md) set a channel post's share sheet at twenty chats
// and contacts in all. #2 상한 풂 (handoff/analysis-forward-limit-1126.md §4 · §7): a hundred — the server's repeat window, 100
// a minute per post — while Telegram picks with no bound (tdesktop share_box.cpp:1593-1600 @42f8a36d4). A message forward has
// no bound of its own but the device queue's 100 (forward-cap-lift.test.ts).
// Review 12-23 (1-21 rejoin, backlog #2): on 1-21 the bound is twenty again — the lift waits for the server's pacing in
// production and lives on the March line, where this file's hundred stands. b0121-forward-cap-as-shipped.
const request = { requestId: 'req1', channelId: 'ch1', channelVersion: '1700000000:5', post: { id: 'p1', revision: 'a'.repeat(64) } }
const chats = (n: number) => Array.from({ length: n }, (_, i) => ({ chatId: `c${i}`, messageId: `m${i}` }))
const people = (n: number) => Array.from({ length: n }, (_, i) => ({ uid: `u${i}`, messageId: `n${i}` }))

test('twenty for a channel post, and for a message forward (1-21)', () => {
  assert.equal((share as Record<string, unknown>).maxChannelForwardTargets, 20)
  assert.equal(maxForwardTargets, 20)
})

test('main takes twenty in all and refuses the next (1-21)', () => {
  assert.equal(share.channelPostForwardRequest({ id: 'op1', share: request, targets: chats(20) }).targets.length, 20)
  assert.equal(share.channelPostForwardRequest({ id: 'op1', share: request, targets: chats(12), contacts: people(8) }).contacts.length, 8)
  assert.throws(() => share.channelPostForwardRequest({ id: 'op1', share: request, targets: chats(21) }))
  assert.throws(() => share.channelPostForwardRequest({ id: 'op1', share: request, targets: chats(11), contacts: people(10) }))
})

test('the box lets as many be chosen as main takes and not the next', () => {
  const box = readFileSync('src/renderer/src/boxes/channel-forward-box.tsx', 'utf8')
  assert.doesNotMatch(box, /\bmaxForwardTargets\b/)
  assert.equal(box.match(/chosen < maxChannelForwardTargets \?/g)?.length, 2, 'a chat and a contact')
  assert.equal(box.match(/!checked && chosen >= maxChannelForwardTargets/g)?.length, 2, 'the chats\' and the contacts\' rows')
  assert.match(box, /!selected\.includes\(saved\.chatId\) && chosen >= maxChannelForwardTargets/, 'saved messages\' row')
})
