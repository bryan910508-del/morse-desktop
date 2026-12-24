import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { ChannelPosts } from '../../src/main/accounts/channel-posts'
import type { FirestoreReader, ReadCredentials, WatchEvents } from '../../src/main/network/firestore-rpc'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'

// #657 (review 12-24, from #638): a post written since the last visit, pressed in the feed or on a room's card. The channel opens with the
// posts it had, the new one was not among them, and the press was dropped before the server had answered.
const credentials: ReadCredentials = { signal: new AbortController().signal, authorize: async () => { throw new Error('offline') } }
const at = { seconds: '1790121600', nanos: 0 }, root = `${documents}/channels/a`
const channel: FirestoreDocument = { name: root, updateTime: at, createTime: at, fields: { ownerId: { stringValue: 'someone' }, name: { stringValue: '채널' }, type: { stringValue: 'public' }, isPublic: { booleanValue: true } } }
const post = (name: string): [string, FirestoreDocument] => [`${root}/posts/${name}`, { name: `${root}/posts/${name}`, updateTime: at, createTime: at, fields: { channelId: { stringValue: 'a' }, authorId: { stringValue: 'someone' },
  text: { stringValue: name }, visibility: { stringValue: 'subscribers' }, createdAt: { timestampValue: at }, likedBy: { arrayValue: { values: [] } }, likeCount: { integerValue: '0' }, commentCount: { integerValue: '0' } } }]
const member = new Map<string, FirestoreDocument>([[root, channel], [`${root}/subscribers/me`, { name: `${root}/subscribers/me`, updateTime: at, fields: { uid: { stringValue: 'me' } } }]])

test('#657 main says when the posts are those of the last visit', () => {
  const watches: { target: string; events: WatchEvents }[] = []
  const reader = { watch: (target: unknown, _signal: AbortSignal, events: WatchEvents) => { watches.push({ target: JSON.stringify(target), events }); events.state('loading'); return () => {} } } as unknown as FirestoreReader
  const posts = new ChannelPosts('me', credentials, () => ({ doc: channel, reader }) as never, () => {})
  const last = (feed: boolean) => watches.filter(watch => watch.target.includes('structuredQuery') === feed).at(-1)!.events
  const said = (): unknown[] => { const now = posts.snapshot as { status: string; kept?: true; posts: { id: string }[] }; return [now.status, now.kept ?? false, now.posts.map(item => item.id).join()] }
  posts.open({ requestId: 'r1', channelId: 'a' }); last(false).snapshot(member); last(true).snapshot(new Map([post('p1')])); assert.deepEqual(said(), ['ready', false, 'p1'])
  posts.dismiss('r1'); posts.open({ requestId: 'r2', channelId: 'a' }); assert.deepEqual(said(), ['ready', true, 'p1'])
  last(false).snapshot(member); assert.deepEqual(said(), ['ready', true, 'p1'], 'who may read it is known, its posts not yet')
  last(true).snapshot(new Map([post('p1'), post('p2')])); assert.equal(said()[1], false)
})

test('#657 the press waits for the server\'s own list, and only that list drops it', async () => {
  const kept = await import('../../src/renderer/src/channels/kept-channels') as unknown as { pressedPost?(id: string, posts: { id: string }[] | null, said: { status: string; kept?: true } | null): unknown }
  assert.ok(kept.pressedPost, 'pressedPost')
  const old = [{ id: 'p1' }], now = [{ id: 'p1' }, { id: 'p2' }]
  assert.equal(kept.pressedPost('p2', null, null), 'wait'); assert.equal(kept.pressedPost('p2', old, null), 'wait'); assert.equal(kept.pressedPost('p2', old, { status: 'loading' }), 'wait')
  assert.equal(kept.pressedPost('p2', old, { status: 'ready', kept: true }), 'wait')
  assert.equal(kept.pressedPost('p2', now, { status: 'ready' }), now[1]); assert.equal(kept.pressedPost('p1', old, null), old[0], 'one it had opens at once')
  assert.equal(kept.pressedPost('gone', now, { status: 'ready' }), null)
  const section = readFileSync('src/renderer/src/channels/channel-section.tsx', 'utf8')
  assert.match(section, /const post = pressedPost\(openedAt, posts, said\)\n\s+if \(post === 'wait'\) return/)
  assert.match(section, /const late = setTimeout\(\(\) => controller\.clearChannelPost\(\), 30_000\)/)
})
