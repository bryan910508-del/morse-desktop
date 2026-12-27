import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as forward from '../../src/shared/forward'
import { forwardBatchRequest, maxForwardMessages } from '../../src/shared/forward-batch'
import { textForwardBatchRequest } from '../../src/shared/forward-text-batch'
import { maxForwardDraftMessages } from '../../src/shared/forward-draft'
import { forwardSheetRows, forwardSheetScheduleRequest } from '../../src/shared/forward-sheet'
import { inquiryForwardRequest } from '../../src/shared/channel-inquiries'
import { maxChannelForwardTargets } from '../../src/shared/channel-share'
import { maxForwardJobTargets } from '../../src/main/storage/forward-job-protocol'

// Review 12-01 11:0x ③ (backlog #53 ⑤, reports/desktop/2026-11-27-forward-cap-lift.md §5 · §7 · §8, 3월): every forward into
// chats is now a forward job (④-a d581929b · ④-b 18b8f5cc — the job names its chats and feeds the device queue copy by copy,
// 80 at a time), so the bounds the queue set go: a forward names chats up to the job's bound (Telegram's share box has none,
// tdesktop share_box.cpp:1593-1600 @42f8a36d4; Android: no bound) and a hundred messages (Android d80f9d73); nothing is
// refused for being more than can go at once. What does not go through a job keeps its own: a scheduled or «온라인시
// 보내기» forward writes every copy as a server queue document now — twenty chats (Android MAX_DEFERRED_TARGETS); a forward
// into inquiry rooms goes room by room through the inquiry queue — a hundred, as before; a channel post's share — the
// server's window, a hundred a minute per post.
const source = (id = 'm0') => ({ chatId: 'src1', messageId: id, version: '1700000000:0' })
const batch = (messages: number, chats: number) => ({ id: 'op1', sources: Array.from({ length: messages }, (_, i) => source(`m${i}`)),
  targets: Array.from({ length: chats }, (_, i) => ({ chatId: `c${i}`, messageIds: Array.from({ length: messages }, (_, j) => `n${i}_${j}`) })) })
const caps = forward as unknown as Record<string, unknown>

test('F-1 the bounds: chats up to the job\'s, a hundred messages; scheduled twenty, inquiry rooms and a post\'s share a hundred', () => {
  assert.equal(forward.maxForwardTargets, maxForwardJobTargets)
  assert.equal(forward.maxForwardTargets, 10_000)
  assert.equal(maxForwardMessages, 100)
  assert.equal(maxForwardDraftMessages, 100)
  assert.equal(caps.maxDeferredForwardTargets, 20)
  assert.equal(caps.maxInquiryForwardTargets, 100)
  assert.equal(maxChannelForwardTargets, 100)
})

test('F-2 one forward is never refused for being more than goes at once; only its own bounds refuse', () => {
  assert.equal('fitsAtOnce' in forward, false, 'no at-once check left')
  assert.equal(forwardBatchRequest(batch(10, 11)).targets.length, 11)
  assert.equal(forwardBatchRequest(batch(100, 300)).targets.length, 300)
  assert.equal(textForwardBatchRequest(batch(2, 51)).targets.length, 51)
  assert.throws(() => forwardBatchRequest(batch(101, 1)), /메시지는 100개/)
  const chats = (n: number) => Array.from({ length: n }, (_, i) => ({ chatId: `c${i}`, messageId: `n${i}` }))
  assert.equal(forward.forwardRequest({ id: 'op1', source: source(), targets: chats(10_000) }).targets.length, 10_000)
  assert.throws(() => forward.forwardRequest({ id: 'op1', source: source(), targets: chats(10_001) }), /10000개 이내/)
  const outbox = readFileSync('src/main/messaging/outbox.ts', 'utf8')
  assert.doesNotMatch(outbox, /fitsAtOnce/)
})

test('F-3 a scheduled or «온라인시 보내기» forward takes twenty chats, and the box offers it only then', () => {
  const ids = (n: number) => Array.from({ length: n }, (_, i) => `c${i}`)
  const request = (n: number, messages = 1) => ({ id: 'op1', kind: 'scheduled', scheduledAt: 5, silent: false, targets: ids(n), items: { sources: Array.from({ length: messages }, (_, i) => source(`m${i}`)) } })
  assert.equal(forwardSheetScheduleRequest(request(20, 100)).targets.length, 20)
  assert.throws(() => forwardSheetScheduleRequest(request(21)), /20개 이내/)
  const choice = (n: number) => ({ chats: ids(n).map(chatId => ({ chatId, kind: 'group' as const })), rooms: 0, savedId: 'memo_me', fromInquiry: false, scheduleOn: true })
  assert.deepEqual(forwardSheetRows(choice(20)), { silent: true, schedule: 'scheduled', online: false })
  assert.deepEqual(forwardSheetRows(choice(21)), { silent: true, schedule: null, online: false })
})

test('F-4 inquiry rooms keep a hundred, counted on their own in the box', () => {
  const rooms = (n: number) => Array.from({ length: n }, (_, i) => `ch${i}_sub1`)
  assert.equal(inquiryForwardRequest({ id: 'op1', source: source(), inquiryIds: rooms(100) }).inquiryIds.length, 100)
  assert.throws(() => inquiryForwardRequest({ id: 'op1', source: source(), inquiryIds: rooms(101) }), /100개 이내/)
  const box = readFileSync('src/renderer/src/boxes/share-box.tsx', 'utf8')
  assert.match(box, /chosen < maxForwardTargets && selectedRooms\.length < maxInquiryForwardTargets \? \[\.\.\.current, inquiryId\] : current/)
  assert.match(box, /disabled=\{busy \|\| \(!checked && \(chosen >= maxForwardTargets \|\| selectedRooms\.length >= maxInquiryForwardTargets\)\)\}/)
})
