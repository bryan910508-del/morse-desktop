import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as share from '../../src/main/accounts/forward-media-share'

// Review 11-27 11:1x ③: a channel post's share to up to 100 chats asked the server for every chat at once (Promise.all).
// The server counts a post's first share in the account's window and makes its copies there (morse-media-share.js RATE,
// 30 a minute, :84-85 @dbfd4943), and a share of a post already shared as a repeat (REPEAT, 100 a minute, :86-91) that
// copies nothing. All at once, every call is a first: past thirty they are refused and those chats get the card. So the
// first chat is asked alone — it makes the copies — and the rest as repeats, four at a time at most (Android asks them in
// turn, AccountMessageForwarding enqueueChannelPost).
const Share = (share as Record<string, unknown>).ChannelForwardShare as new (...args: unknown[]) => { shared(channelId: string, postId: string, targets: string[], signal: AbortSignal): Promise<Map<string, unknown>> }
const answered = { sourceURLs: ['gs://talky-a38c3.firebasestorage.app/channel_posts/ch1/a.jpg'], resourceURLs: ['gs://talky-a38c3.firebasestorage.app/chat_media/chpost_ch1/g1_a.jpg'], resourceSizes: [10] }

test('the first chat is asked alone, then the rest four at a time at most, in order of the chats', async () => {
  let running = 0, most = 0, firstDone = false
  const started: string[] = [], beforeFirst: string[] = []
  const call = async (_auth: unknown, _name: string, data: Record<string, unknown>) => {
    const target = String(data.targetChatId)
    started.push(target); if (!firstDone && target !== 'c0') beforeFirst.push(target)
    running++; most = Math.max(most, running)
    await new Promise(resolve => setTimeout(resolve, target === 'c0' ? 20 : 5))
    running--; if (target === 'c0') firstDone = true
    return target === 'c7' ? { ok: true, shared: [], refused: [{ postId: 'p1', reason: 'OVER_LIMIT' }] } : { ok: true, shared: [{ postId: 'p1', ...answered }], refused: [] }
  }
  const targets = Array.from({ length: 30 }, (_, i) => `c${i}`)
  const found = await new Share({}, async () => true, call).shared('ch1', 'p1', targets, new AbortController().signal)
  assert.deepEqual(beforeFirst, [], 'nothing goes before the first chat\'s answer')
  assert.ok(most <= 4, `at most four at once (was ${most})`)
  assert.ok(most > 1, 'the repeats do go side by side')
  assert.deepEqual(started, targets, 'asked in the chats\' order')
  assert.deepEqual([...found.keys()], targets.filter(target => target !== 'c7'), 'the answer keeps the chats\' order; a refused one gets none')
})

test('a first chat that fails does not stop the rest; an abort stops what has not started', async () => {
  const asked: string[] = []
  const failing = async (_auth: unknown, _name: string, data: Record<string, unknown>) => {
    asked.push(String(data.targetChatId))
    if (data.targetChatId === 'c0') throw new Error('unavailable')
    return { ok: true, shared: [{ postId: 'p1', ...answered }], refused: [] }
  }
  const found = await new Share({}, async () => true, failing).shared('ch1', 'p1', ['c0', 'c1', 'c2'], new AbortController().signal)
  assert.deepEqual([...found.keys()], ['c1', 'c2'])
  const abort = new AbortController(), seen: string[] = []
  const slow = async (_auth: unknown, _name: string, data: Record<string, unknown>) => {
    seen.push(String(data.targetChatId)); if (data.targetChatId === 'c0') abort.abort()
    return { ok: true, shared: [{ postId: 'p1', ...answered }], refused: [] }
  }
  await new Share({}, async () => true, slow).shared('ch1', 'p1', ['c0', 'c1', 'c2', 'c3', 'c4', 'c5'], abort.signal)
  assert.deepEqual(seen, ['c0'], 'aborted after the first: no more asked')
})
