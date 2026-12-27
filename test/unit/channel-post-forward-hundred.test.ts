import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as share from '../../src/shared/channel-share'
import { maxForwardTargets } from '../../src/shared/forward'

// Review 11-25 11:4x (reports/desktop/2026-11-25-plan-share-picker-limit.md) set a channel post's share sheet at twenty chats
// and contacts in all. #2 상한 풂 (handoff/analysis-forward-limit-1126.md §4 · §7): a hundred — the server's repeat window, 100
// a minute per post — while Telegram picks with no bound (tdesktop share_box.cpp:1593-1600 @42f8a36d4). A message forward has
// no bound of its own but the device queue's 100 (forward-cap-lift.test.ts) — since #53 ⑤ the forward job's
// (b0301-forward-cap-five.test.ts); the channel post's share keeps its hundred.
const request = { requestId: 'req1', channelId: 'ch1', channelVersion: '1700000000:5', post: { id: 'p1', revision: 'a'.repeat(64) } }
const chats = (n: number) => Array.from({ length: n }, (_, i) => ({ chatId: `c${i}`, messageId: `m${i}` }))
const people = (n: number) => Array.from({ length: n }, (_, i) => ({ uid: `u${i}`, messageId: `n${i}` }))

test('a hundred for a channel post; a message forward the job\'s bound', () => {
  assert.equal((share as Record<string, unknown>).maxChannelForwardTargets, 100)
  assert.equal(maxForwardTargets, 10_000)
})

test('main takes a hundred in all and refuses the next', () => {
  assert.equal(share.channelPostForwardRequest({ id: 'op1', share: request, targets: chats(100) }).targets.length, 100)
  assert.equal(share.channelPostForwardRequest({ id: 'op1', share: request, targets: chats(60), contacts: people(40) }).contacts.length, 40)
  assert.throws(() => share.channelPostForwardRequest({ id: 'op1', share: request, targets: chats(101) }))
  assert.throws(() => share.channelPostForwardRequest({ id: 'op1', share: request, targets: chats(51), contacts: people(50) }))
})

test('the box lets a hundred be chosen and not the next', () => {
  const box = readFileSync('src/renderer/src/boxes/channel-forward-box.tsx', 'utf8')
  assert.doesNotMatch(box, /\bmaxForwardTargets\b/)
  assert.equal(box.match(/chosen < maxChannelForwardTargets \?/g)?.length, 2, 'a chat and a contact')
  assert.equal(box.match(/!checked && chosen >= maxChannelForwardTargets/g)?.length, 2, 'the chats\' and the contacts\' rows')
  assert.match(box, /!selected\.includes\(saved\.chatId\) && chosen >= maxChannelForwardTargets/, 'saved messages\' row')
})
