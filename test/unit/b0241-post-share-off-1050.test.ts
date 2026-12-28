import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { planPostShare, postToShare } from '../../src/main/accounts/channel-post-share'
import { ChannelPosts } from '../../src/main/accounts/channel-posts'
import { documents } from '../../src/main/network/firestore-values'
import { selectedMessagesText } from '../../src/shared/message-copy'
import type { ChatMessage } from '../../src/shared/model'

// #1050 (contracts/993 §2): the ways round a subscribers-only post's card — the switch going off while the box is open, a card forwarded without names
// (b0241-post-share-993.test.ts has that one), and several messages copied.
const str = (stringValue: string) => ({ stringValue }), list = (values: unknown[]) => ({ arrayValue: { values } }), me = 'u1', at = { seconds: '1795770000', nanos: 0 }, bucket = 'gs://talky-a38c3.firebasestorage.app'
const doc = (visibility: string, openToAll?: boolean) => ({ name: `${documents}/channels/ch1/posts/p1`, updateTime: at, createTime: at, fields: { channelId: str('ch1'), authorId: str('owner'), visibility: str(visibility), text: str('글'), createdAt: { timestampValue: at },
  mediaKeys: list([str(`${bucket}/channel_posts/ch1/a.jpg`)]), mediaTypes: list([str('image')]), mediaWidthsPx: list([{ integerValue: '800' }]), mediaHeightsPx: list([{ integerValue: '600' }]), ...(openToAll === undefined ? {} : { openToAll: { booleanValue: openToAll } }) } })
const shared = { sourceURLs: [`${bucket}/channel_posts/ch1/a.jpg`], resourceURLs: [`${bucket}/chat_media/chpost_ch1/g1_a.jpg`], resourceSizes: [10] }
const plan = (isPublic: boolean, visibility: string, openToAll?: boolean) => planPostShare(postToShare(me, { id: 'ch1', name: '채널', isPublic }, doc(visibility, openToAll) as never), ['c1'], new Map([['c1', { shared }]]) as never)

test('a server whose switch is off already gives a closed post\'s photos: they are not sent, and the chat is said to have been missed', () => {
  for (const closed of [plan(true, 'subscribers'), plan(false, 'subscribers', false), plan(false, 'public')]) assert.deepEqual(closed, { sends: {}, link: false, unsent: ['c1'] })
  for (const open of [plan(true, 'public'), plan(false, 'public', true)]) assert.deepEqual([Object.keys(open.sends), open.unsent], [['c1'], []], 'one everyone may see goes as before')
})

test('the switch went off while the box was open: the way of before takes only a share of the list on screen, and the box\'s is none', () => {
  const forwardSource = (value: object | null, request: object) => () => ChannelPosts.prototype.forwardSource.call({ value } as never, request as never)
  assert.throws(forwardSource({ requestId: 'the list' }, { requestId: 'the box', channelId: 'ch1', channelVersion: '1:0', post: { id: 'p1', revision: 'r' } }), /공유 대상을 다시 선택/)
  assert.match(readFileSync('src/renderer/src/channels/post-share.tsx', 'utf8'), /showChannelPostForwardBox\(accountUid, \{ requestId: crypto\.randomUUID\(\)/)
})

test('several messages copied: the card is named, neither the channel nor its address', () => {
  const message = (id: string, more: object) => ({ id, kind: 'text', text: '안녕', encrypted: false, system: false, position: { seconds: 1, nanoseconds: 0, id }, ...more }) as unknown as ChatMessage
  const card = { channelId: 'ch1', postId: 'p1', channelName: '비밀 채널', photo: '', isPublic: false, kind: 'image', blur: '' }, text = '비밀 채널\nhttps://talky-a38c3.web.app/channel/ch1/post/p1'
  const both = selectedMessagesText([message('a', {}), message('b', { text, postCard: card })], () => '민수')
  assert.match(both, /채널에서 공유한 게시물/); assert.match(both, /안녕/); assert.doesNotMatch(both, /비밀 채널|https:/)
  assert.doesNotMatch(selectedMessagesText([message('b', { text, postCard: card })], () => '민수'), /비밀 채널|https:/)
})
