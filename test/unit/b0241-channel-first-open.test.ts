import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { afterEach, test } from 'node:test'
import { ChannelsSession } from '../../src/main/accounts/channels'
import type { ReadCredentials } from '../../src/main/network/firestore-rpc'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'

// The user, 12-24 («수정 계속하고 한번에 테스트 해서 최적화 시키는걸로하자»): a channel opened for the first time took 3.4 s in 0.241.61 and in 0.241.63 alike, the channels tab
// 5 s. Each step — the lists, the channels, what the account may see, the posts — listened on a Listen stream of its own, one after the other, and the
// server takes ≈1.7 s to start one; a target added to a stream already open is answered in ≈0.35 s (reports/desktop/2026-12-14-first-open-ms, what rooms do
// since #294). tdesktop asks for a channel's history over its one connection (history_widget.cpp:4988- firstLoadMessages).
const credentials: ReadCredentials = { signal: new AbortController().signal, authorize: async () => ({ idToken: 'id', appCheckToken: 'check', expiresAt: Date.now() + 3600000 }) }
const at = { seconds: '1790121600', nanos: 0 }, uid = 'me'
const channelName = (id: string): string => `${documents}/channels/${id}`
const doc = (name: string, fields: Record<string, unknown>): FirestoreDocument => ({ name, updateTime: at, createTime: at, fields } as unknown as FirestoreDocument)
const channel = (id: string, owner: string): FirestoreDocument => doc(channelName(id), { ownerId: { stringValue: owner }, name: { stringValue: id }, createdAt: { timestampValue: at } })
const post = (id: string, name: string): FirestoreDocument => doc(`${channelName(id)}/posts/${name}`, { channelId: { stringValue: id }, authorId: { stringValue: uid }, text: { stringValue: name },
  visibility: { stringValue: 'public' }, createdAt: { timestampValue: at }, likedBy: { arrayValue: { values: [] } }, likeCount: { integerValue: '0' }, commentCount: { integerValue: '0' } })
const tick = () => new Promise(resolve => setImmediate(resolve))
interface Added { targetId: number; resumeToken?: unknown; documents?: { documents: string[] }; query?: { parent: string; structuredQuery: { from: { collectionId: string }[] } } }
class FakeStream extends EventEmitter {
  written: { addTarget?: Added; removeTarget?: number }[] = []
  cancelled = false
  write(item: { addTarget?: Added; removeTarget?: number }): boolean { this.written.push(item); return true }
  cancel(): void { this.cancelled = true }
  asked(match: (target: Added) => boolean): Added { const found = this.written.flatMap(item => item.addTarget ? [item.addTarget] : []).filter(match).at(-1); assert.ok(found, 'asked on this stream'); return found }
  answer(match: (target: Added) => boolean, docs: FirestoreDocument[]): void {
    const { targetId } = this.asked(match)
    for (const item of docs) this.emit('data', { documentChange: { document: item, targetIds: [targetId] } })
    this.emit('data', { targetChange: { targetChangeType: 'CURRENT', targetIds: [targetId] } })
    this.emit('data', { targetChange: { targetChangeType: 'NO_CHANGE', targetIds: [targetId], readTime: at, resumeToken: Buffer.from(`t${targetId}`) } })
  }
}
const subscriptions = (target: Added): boolean => target.query?.structuredQuery.from[0]?.collectionId === 'subscriptions'
const owned = (target: Added): boolean => target.query?.structuredQuery.from[0]?.collectionId === 'channels'
const channels = (target: Added): boolean => Boolean(target.documents?.documents.every(name => name.split('/').length === channelName('x').split('/').length))
const access = (id: string) => (target: Added): boolean => Boolean(target.documents?.documents.includes(`${channelName(id)}/subscribers/${uid}`))
const posts = (id: string) => (target: Added): boolean => target.query?.parent === channelName(id)

const made: ChannelsSession[] = []
afterEach(() => { for (const session of made.splice(0)) session.close() })
// The session as the app makes it; only the connection under its reader is not the real one.
async function shown() {
  const session = new ChannelsSession(uid, credentials, () => {}), streams: FakeStream[] = []
  made.push(session); session.connection(true); session.setVisible(true)
  ;(session as unknown as { reader: { client: unknown } }).reader.client = { listen: () => { const stream = new FakeStream(); streams.push(stream); return stream }, close: () => {}, getChannel: () => ({ getConnectivityState: () => 2 }) }
  await tick()
  return { session, streams }
}
async function listed() {
  const all = await shown(), [stream] = all.streams
  all.streams.find(each => each.written.some(item => item.addTarget && subscriptions(item.addTarget)))!.answer(subscriptions, [doc(`${documents}/users/${uid}/subscriptions/theirs`, {})])
  all.streams.find(each => each.written.some(item => item.addTarget && owned(item.addTarget)))!.answer(owned, [channel('mine', uid)])
  await tick()
  return { ...all, stream: stream! }
}

test('the two lists and the channels of them are asked on one stream', async () => {
  const { session, streams, stream } = await listed()
  assert.equal(streams.length, 1, 'one stream for the subscriptions, the own channels and the channels subscribed to')
  stream.answer(channels, [channel('theirs', 'ann')])
  assert.deepEqual(session.snapshot.items.map(item => [item.id, item.status]).sort(), [['mine', 'ready'], ['theirs', 'ready']])
  session.close()
})

test('a channel opened for the first time starts no stream: what may be seen and then the posts are asked on the open one', async () => {
  const { session, streams, stream } = await listed()
  session.posts.open({ requestId: 'r1', channelId: 'mine' }); await tick()
  assert.equal(streams.length, 1, 'what the account may see of it')
  stream.answer(access('mine'), [channel('mine', uid)]); await tick()
  assert.equal(streams.length, 1, 'its posts')
  stream.answer(posts('mine'), [post('mine', 'p1'), post('mine', 'p2')])
  assert.deepEqual([session.snapshot.posts?.status, session.snapshot.posts?.posts.length], ['ready', 2])
  const targets = [stream.asked(access('mine')).targetId, stream.asked(posts('mine')).targetId]
  session.posts.dismiss('r1')
  assert.deepEqual(stream.written.flatMap(item => item.removeTarget ?? []).sort(), targets.sort(), 'left: its two targets go')
  assert.equal(stream.cancelled, false, 'and the stream stays for the next channel')
  session.posts.open({ requestId: 'r2', channelId: 'theirs' }); await tick()
  assert.equal(streams.length, 1)
  session.close(); assert.equal(stream.cancelled, true)
})

test('a channel whose posts are refused ends alone: the list goes on', async () => {
  const { session, stream } = await listed()
  stream.answer(channels, [channel('theirs', 'ann')])
  session.posts.open({ requestId: 'r1', channelId: 'mine' }); await tick()
  stream.answer(access('mine'), [channel('mine', uid)]); await tick()
  stream.emit('data', { targetChange: { targetChangeType: 'REMOVE', targetIds: [stream.asked(posts('mine')).targetId], cause: { code: 7, message: 'no' } } })
  assert.equal(session.snapshot.posts?.status, 'error')
  assert.equal(session.snapshot.status, 'ready'); assert.equal(session.snapshot.items.length, 2)
  stream.answer(channels, [channel('theirs', 'ann')])
  assert.equal(stream.cancelled, false)
  session.close()
})

test('left and opened again, or the line gone and back: what was shown stays, and every list goes on from where it was', async () => {
  for (const way of ['left', 'line'] as const) {
    const { session, streams, stream } = await listed()
    stream.answer(channels, [channel('theirs', 'ann')])
    session.posts.open({ requestId: 'r1', channelId: 'mine' }); await tick()
    stream.answer(access('mine'), [channel('mine', uid)]); await tick()
    stream.answer(posts('mine'), [post('mine', 'p1')])
    if (way === 'left') { session.setVisible(false, true); assert.equal(stream.cancelled, true); session.setVisible(true) }
    else { stream.emit('error', Object.assign(new Error('gone'), { code: 14 })); assert.deepEqual([session.snapshot.status, session.snapshot.posts?.status], ['ready', 'ready'], 'while it is away'); (session as unknown as { reader: { reconnectNow(): void } }).reader.reconnectNow() }
    await tick()
    assert.equal(streams.length, 2, way); assert.deepEqual([session.snapshot.status, session.snapshot.posts?.status, session.snapshot.posts?.posts.length], ['ready', 'ready', 1], way)
    const again = streams[1]!
    assert.deepEqual([subscriptions, owned, channels, access('mine'), posts('mine')].map(match => Boolean(again.asked(match).resumeToken)), [true, true, true, true, true], way)
    for (const match of [subscriptions, owned, channels, access('mine')]) again.answer(match, [])
    again.answer(posts('mine'), [post('mine', 'p2')])
    assert.deepEqual([session.snapshot.status, session.snapshot.kept, session.snapshot.items.length, session.snapshot.posts?.posts.length], ['ready', undefined, 2, 2], way)
    session.close()
  }
})
