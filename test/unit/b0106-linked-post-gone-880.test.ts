// #880 (the iPhone's ec76611a4): the rules read a post's own document, so a deleted post of a public channel is refused to someone who does not subscribe, as a
// post for subscribers is. The link of either said the connection was to be checked. The channel's record of deleted posts tells the two apart.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { ChannelPublicPreview } from '../../src/main/accounts/channel-public-preview'
import type { WatchEvents } from '../../src/main/network/firestore-rpc'
import { documents, ReadFailure } from '../../src/main/network/firestore-values'
import { setLanguage } from '../../src/shared/i18n'

const tick = () => new Promise(resolve => setTimeout(resolve, 5)), path = `${documents}/channels/c1`
const refused = new ReadFailure('permission', 'PERMISSION_DENIED')
function opened(record: () => Promise<unknown>, linkedPostId: string | null = 'p1') {
  const preview = new ChannelPublicPreview('me', { signal: new AbortController().signal } as never, () => true, () => {}, () => {}), asked: string[] = [], watched: WatchEvents[] = []
  const inner = preview as unknown as { startPosts(owner: unknown): void; owner: unknown; value: unknown }
  const owner = { root: { name: path, fields: {} }, answered: null, request: { requestId: 'r1', searchRequestId: null, channelId: 'c1', linkedPostId, version: '1:0' }, abort: new AbortController(), stopRoot: null, stopPosts: null, feedGeneration: 0,
    reader: { watch: (_t: unknown, _s: AbortSignal, events: WatchEvents) => { watched.push(events); return () => {} }, getDocument: async (name: string) => { asked.push(name); return record() }, close: () => {} } }
  inner.owner = owner
  inner.value = { requestId: 'r1', searchRequestId: null, channelId: 'c1', version: '1:0', photos: null, linkedPostId, membership: null, comments: null, media: null, status: 'ready', metadata: { access: 'public' }, message: '', postsRequested: true, postStatus: 'idle', posts: [], postMessage: '' }
  inner.startPosts(owner)
  return { preview, asked, watched, again: () => inner.startPosts(owner), now: () => ({ status: preview.snapshot!.postStatus, says: preview.snapshot!.postMessage }) }
}

test('a deleted post\'s link says it is not there; one for subscribers says so', async () => {
  const gone = opened(async () => ({ name: `${path}/deletedPosts/p1`, fields: {} })); gone.watched[0]!.state('error', refused); await tick()
  assert.deepEqual(gone.asked, [`${path}/deletedPosts/p1`]); assert.deepEqual(gone.now(), { status: 'blocked', says: '게시물을 찾을 수 없어요.' })
  const closed = opened(async () => null); closed.watched[0]!.state('error', refused); await tick()
  assert.deepEqual(closed.now(), { status: 'blocked', says: '구독자만 볼 수 있는 게시물이에요' })
})
test('what was not read is still that: the network, the record itself not read, and the channel\'s own list', async () => {
  const away = opened(async () => null); away.watched[0]!.state('error', new ReadFailure('network', 'UNAVAILABLE')); await tick()
  assert.deepEqual(away.asked, []); assert.equal(away.now().status, 'error'); assert.match(away.now().says, /불러오지 못했어요\. 잠시 후 다시 시도/)
  const signedOut = opened(async () => null); signedOut.watched[0]!.state('error', new ReadFailure('permission', 'UNAUTHENTICATED')); await tick(); assert.deepEqual(signedOut.asked, []); assert.equal(signedOut.now().status, 'error')
  const half = opened(async () => { throw new ReadFailure('network', 'UNAVAILABLE') }); half.watched[0]!.state('error', refused); await tick()
  assert.equal(half.now().status, 'error'); assert.match(half.now().says, /불러오지 못했어요\. 잠시 후 다시 시도/)
  const list = opened(async () => null, null); list.watched[0]!.state('error', refused); await tick()
  assert.deepEqual(list.asked, []); assert.equal(list.now().status, 'error')
})
test('an answer that comes after the posts were asked for again, or after it closed, changes nothing', async () => {
  let answer!: (value: unknown) => void
  const late = opened(() => new Promise(resolve => { answer = resolve })); late.watched[0]!.state('error', refused); late.again(); answer(null); await tick()
  assert.equal(late.now().status, 'loading')
  const shut = opened(() => new Promise(resolve => { answer = resolve })); shut.watched[0]!.state('error', refused); shut.preview.pause(); answer(null); await tick()
  assert.equal(shut.preview.snapshot, null)
})
test('the words are the two phones\'', () => {
  const source = '구독자만 볼 수 있는 게시물이에요', words = { en: 'This post is for subscribers only', ja: '登録者のみ閲覧できる投稿です', ru: 'Этот пост только для подписчиков' }
  for (const [language, text] of Object.entries(words)) assert.equal(JSON.parse(readFileSync(`src/shared/i18n/${language}.json`, 'utf8'))[source], text)
  setLanguage('ko')
})
