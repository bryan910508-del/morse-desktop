import assert from 'node:assert/strict'
import { mock, test } from 'node:test'
import { pollOrder } from '../../src/shared/poll-results'
import type { ChatMessage, MessagePoll } from '../../src/shared/model'

// #1192 (contracts/1191-polls-on.md, 3 · 10): a vote just given does not go back to «투표 전» while this account's own answer is read again,
// and «선택지 섞기» puts the answers in the phones' order.
Object.assign(globalThis, { window: Object.assign(globalThis, { morse: { mutateMessage: async () => {}, dismissMessageAction: async () => {} } }) })

const poll = (over: Partial<MessagePoll> = {}): MessagePoll => ({ question: 'q', options: ['a', 'b', 'c'], anonymous: true, multipleAnswers: false, quiz: false, correctOption: null,
  canRevote: true, shuffleOptions: false, voteCounts: [2, 5, 1], totalVoters: 8, mine: [], closed: false, ...over })
let made = 0
const room = (value: MessagePoll, version = '100:0', id = `m${++made}`): ChatMessage => ({ id, chatId: 'room', version, kind: 'poll', encrypted: false, text: '', reactions: [], poll: value }) as unknown as ChatMessage
const queue = (items: unknown[] = []) => ({ ready: true, items }) as never

test('the vote stays while the room\'s copy moves on ahead of the own answer', async () => {
  const { overlayMessage, reconcileMessages, votePoll } = await import('../../src/renderer/src/history/message-overlay')
  const first = room(poll())
  assert.equal(await votePoll('me', first, [1]), true)
  assert.deepEqual(overlayMessage('me', first)!.poll, poll({ mine: [1], voteCounts: [2, 6, 1], totalVoters: 9 }))
  // A reaction moves the message: neither the vote nor its numbers go.
  const reacted = { ...first, version: '101:0' }
  reconcileMessages('me', 'room', [reacted])
  assert.deepEqual(overlayMessage('me', reacted)!.poll, poll({ mine: [1], voteCounts: [2, 6, 1], totalVoters: 9 }))
  // The server counted it, the own answer is still the one read before: the server's numbers, the vote kept.
  const counted = { ...first, version: '102:0', poll: poll({ voteCounts: [3, 6, 1], totalVoters: 10 }) }
  reconcileMessages('me', 'room', [counted])
  assert.deepEqual(overlayMessage('me', counted)!.poll, poll({ mine: [1], voteCounts: [3, 6, 1], totalVoters: 10 }))
  // The answer read says the same: from here on the room's copy alone counts.
  const read = { ...counted, poll: poll({ mine: [1], voteCounts: [3, 6, 1], totalVoters: 10 }) }
  reconcileMessages('me', 'room', [read])
  assert.equal(overlayMessage('me', read), read)
  assert.deepEqual(overlayMessage('me', counted)!.poll!.mine, [], 'nothing is left over it')
})

test('a vote taken back stays taken back until the answer read is none', async () => {
  const { overlayMessage, reconcileMessages, votePoll } = await import('../../src/renderer/src/history/message-overlay')
  const first = room(poll({ mine: [1], voteCounts: [0, 1, 0], totalVoters: 1 }))
  await votePoll('me', first, [])
  const counted = { ...first, version: '101:0', poll: poll({ mine: [1], voteCounts: [0, 0, 0], totalVoters: 0 }) }
  reconcileMessages('me', 'room', [counted])
  assert.deepEqual(overlayMessage('me', counted)!.poll, poll({ mine: [], voteCounts: [0, 0, 0], totalVoters: 0 }))
  const read = { ...counted, poll: poll({ mine: [], voteCounts: [0, 0, 0], totalVoters: 0 }) }
  assert.equal(overlayMessage('me', read), read)
})

test('once the queue is done with it, an answer changed on another device shows; a refused one goes back at once', async () => {
  const { overlayMessage, reconcileActions, reconcileMessages, votePoll } = await import('../../src/renderer/src/history/message-overlay')
  mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  try {
    const first = room(poll())
    await votePoll('me', first, [1])
    const other = { ...first, version: '103:0', poll: poll({ mine: [2], voteCounts: [2, 5, 2], totalVoters: 9 }) }
    assert.deepEqual(overlayMessage('me', other)!.poll!.mine, [1])
    reconcileActions('me', 'room', queue())
    assert.deepEqual(overlayMessage('me', other)!.poll!.mine, [1], 'the listen behind the answer has its time')
    mock.timers.tick(5000); reconcileMessages('me', 'room', [other])
    assert.deepEqual(overlayMessage('me', other)!.poll!.mine, [2])
  } finally { mock.timers.reset() }
})

test('a poll whose own answer is not read yet takes no vote', async () => {
  const { overlayMessage, votePoll } = await import('../../src/renderer/src/history/message-overlay')
  const first = room(poll({ mine: null }))
  assert.equal(await votePoll('me', first, [1]), false)
  assert.equal(overlayMessage('me', first), first)
})

test('«선택지 섞기»: every reader has one order, the same on the phones; the sender and a poll without it have the written one', () => {
  // Worked out apart from this code, with zlib's CRC-32 of «reader + place + message» (iOS MorsePoll.displayOrder, Android PollOptionOrder).
  assert.deepEqual(pollOrder(5, true, 'reader-one', 'poll-1', false), [0, 3, 2, 1, 4])
  assert.deepEqual(pollOrder(5, true, 'reader-two', 'poll-1', false), [0, 3, 4, 2, 1])
  assert.deepEqual(pollOrder(10, true, '한글', '투표', false), [4, 7, 1, 9, 2, 6, 5, 3, 8, 0])
  assert.deepEqual(pollOrder(5, false, 'reader-one', 'poll-1', false), [0, 1, 2, 3, 4])
  assert.deepEqual(pollOrder(5, true, 'reader-one', 'poll-1', true), [0, 1, 2, 3, 4])
  assert.deepEqual(pollOrder(5, true, '', 'poll-1', false), [0, 1, 2, 3, 4])
})
