import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { ChannelReadMarks, type SeenPost } from '../../src/main/accounts/channel-read-marks'
import { storyRead } from '../../src/main/network/story-feed-document'
import { postCovered } from '../../src/shared/unread-entry'
import type { ChatMessage } from '../../src/shared/model'

// Android B623b · B623c pair (review 10:0x): the server moves a story read mark and a channel post read mark forward by
// toMillis() (floored), then the id (iOS main firebase/functions morse-read-history-push.js advancedStoryReadMark :253-260 ·
// advancedChannelReadMark :310-317), and covers post copies the same way (talky-shared morse-channel-post-read.js
// isChannelPostCovered). Desktop chose a channel's furthest post and kept its mark forward by nanoseconds, read a story by
// its fractional millisecond against a mark written floored, and covered post copies by the fractional millisecond — so a
// post or a story written with microseconds was ordered otherwise than the server, and a story could stay unseen right
// after its own mark was written. Now all three go by whole milliseconds, then the id.
const base = 1_750_000_000

test('a channel\'s furthest post, and its mark forward only, in the server\'s order', async () => {
  const writes: string[] = []
  const marks = new ChannelReadMarks(async (_channel, _position, postId) => { writes.push(postId) })
  const post = (id: string, nanoseconds: number): SeenPost => ({ id, own: false, position: { seconds: base, nanoseconds, id: `chpost_${id}` } })
  // Same millisecond: «b» is after «a» for the server, whatever the microseconds.
  assert.equal(marks.seen('c1', [post('a', 900_000), post('b', 100_000)], true), true)
  assert.deepEqual(writes, ['b'], 'the furthest is b')
  assert.equal(marks.seen('c1', [post('a', 900_000)], true), false, 'a is behind the mark')
  assert.deepEqual(writes, ['b'])
})

test('a story is read when it is not after the mark in whole milliseconds, then the id', () => {
  const mark = { maxReadCreatedAt: base * 1000 + 123, maxReadStoryId: 's5' }
  assert.equal(storyRead({ createdAt: base * 1000 + 123.456, storyId: 's5' }, mark), true, 'its own mark, written floored')
  assert.equal(storyRead({ createdAt: base * 1000 + 123.9, storyId: 's3' }, mark), true, 'same millisecond, smaller id')
  assert.equal(storyRead({ createdAt: base * 1000 + 123.1, storyId: 's7' }, mark), false, 'same millisecond, larger id')
  assert.equal(storyRead({ createdAt: base * 1000 + 124, storyId: 's1' }, mark), false, 'a later millisecond')
})

test('a post copy is covered by the channel post read mark in whole milliseconds, then the post id', () => {
  const copy = (postId: string, nanoseconds: number) => ({ id: `chpost_${postId}`, kind: 'channelPost', channelPost: { postId }, position: { seconds: base, nanoseconds, id: `chpost_${postId}` } }) as unknown as ChatMessage
  const mark = { at: base * 1000 + 123, postId: 'p5' }
  assert.equal(postCovered(copy('p3', 123_900_000), mark), true, 'same millisecond, smaller post id')
  assert.equal(postCovered(copy('p7', 123_100_000), mark), false, 'same millisecond, larger post id')
  const values = readFileSync('src/main/network/firestore-values.ts', 'utf8')
  assert.match(values, /\{ at: wholeMilliseconds\(postReadAt\), postId: postReadId \}/, 'the mark itself in whole milliseconds')
})
