import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import { ChannelsSession } from '../../src/main/accounts/channels'
import { forgetDeletedPostDrafts } from '../../src/main/accounts/comment-draft-sweep'
import type { ReadCredentials } from '../../src/main/network/firestore-rpc'
import { documents, ReadFailure, type FirestoreDocument } from '../../src/main/network/firestore-values'
import { blankCommentDrafts, channelsListed, executeCommentDraft, listedChannelsTable } from '../../src/main/storage/channel-comment-drafts'
import type { CommentDraftRecord } from '../../src/shared/channel-comment-drafts'

// #1146: a comment begun and not sent stayed in this device's store after its channel was left on another device or deleted by its owner, and after its post
// was deleted by anyone else (Android 29e88fe33). A public channel's posts are answered without a subscription, so «not in the list» alone lets nothing go.
const store = (): Database.Database => { const db = new Database(':memory:'); db.exec(`CREATE TABLE channel_comment_drafts (channel_id TEXT NOT NULL, post_id TEXT NOT NULL, text TEXT NOT NULL, revision TEXT NOT NULL UNIQUE, parent_id TEXT, parent_revision TEXT, PRIMARY KEY(channel_id,post_id));${listedChannelsTable}`); return db }
const write = (db: Database.Database, channelId: string, postId: string): void => { executeCommentDraft(db, { kind: 'comment-draft-write', request: { channelId, postId, text: `${channelId}/${postId}`, expected: null, revision: randomUUID() } }) }
const drafts = (db: Database.Database): CommentDraftRecord[] => executeCommentDraft(db, { kind: 'comment-draft-list' }) as CommentDraftRecord[]
const list = (db: Database.Database, ids: string[]): string[] => { const gone = channelsListed(db, ids); for (const id of gone) blankCommentDrafts(db, id); return gone }

test('#1146 a channel that was in the list and is not now takes its drafts; one never listed keeps them', () => {
  const db = store(); write(db, 'mine', 'p1'); write(db, 'left', 'p1'); write(db, 'open', 'p1')
  assert.deepEqual(list(db, ['mine', 'left']), [], 'the first list says nothing of what is not in it')
  assert.deepEqual(list(db, ['mine']), ['left']); assert.deepEqual(drafts(db).map(row => row.channelId), ['mine', 'open'])
  assert.deepEqual(list(db, ['mine']), [], 'and once only')
  assert.deepEqual(list(db, []), ['mine']); assert.deepEqual(drafts(db).map(row => row.channelId), ['open'])
})

test('#1146 only a post with its deletion record takes its draft; one that cannot be asked about keeps it', async () => {
  const db = store(); for (const id of ['gone', 'there', 'refused']) write(db, 'c1', id)
  const asked: string[] = []
  await forgetDeletedPostDrafts(drafts(db), async path => {
    asked.push(path); if (path.endsWith('/refused')) throw new ReadFailure('permission')
    return path.endsWith('/gone') ? { name: path, fields: {} } as FirestoreDocument : null
  }, (channelId, postId) => blankCommentDrafts(db, channelId, postId))
  assert.deepEqual(asked.sort(), ['gone', 'refused', 'there'].map(id => `${documents}/channels/c1/deletedPosts/${id}`))
  assert.deepEqual(drafts(db).map(row => row.postId).sort(), ['refused', 'there'])
})

interface Added { targetId: number; query?: { structuredQuery: { from: { collectionId: string }[] } } }
class FakeStream extends EventEmitter {
  written: { addTarget?: Added }[] = []
  write(item: { addTarget?: Added }): boolean { this.written.push(item); return true }
  cancel(): void {}
}
test('#1146 the channels are told when the whole list has come, and again only when it says otherwise', async () => {
  const at = { seconds: '1790121600', nanos: 0 }, uid = 'me', told: string[][] = [], tick = () => new Promise(resolve => setImmediate(resolve))
  const credentials: ReadCredentials = { signal: new AbortController().signal, authorize: async () => ({ idToken: 'id', appCheckToken: 'check', expiresAt: Date.now() + 3600000 }) }
  const session = new ChannelsSession(uid, credentials, () => {}, ids => told.push(ids)), stream = new FakeStream()
  try {
    session.connection(true); session.setVisible(true)
    ;(session as unknown as { reader: { client: unknown } }).reader.client = { listen: () => stream, close: () => {}, getChannel: () => ({ getConnectivityState: () => 2 }) }
    await tick()
    const target = (name: string): number => stream.written.flatMap(item => item.addTarget ? [item.addTarget] : []).find(item => item.query?.structuredQuery.from[0]?.collectionId === name)!.targetId
    let turn = 0
    const current = (id: number): void => { stream.emit('data', { targetChange: { targetChangeType: 'CURRENT', targetIds: [id] } }); stream.emit('data', { targetChange: { targetChangeType: 'NO_CHANGE', targetIds: [id], readTime: { seconds: String(1790121600 + ++turn), nanos: 0 }, resumeToken: Buffer.from(`t${turn}`) } }) }
    const put = (id: number, name: string, fields: Record<string, unknown>): void => { stream.emit('data', { documentChange: { document: { name, updateTime: at, createTime: at, fields }, targetIds: [id] } }) }
    const followed = target('subscriptions'), owned = target('channels')
    put(followed, `${documents}/users/${uid}/subscriptions/a`, {}); put(followed, `${documents}/users/${uid}/subscriptions/b`, {}); current(followed); await tick()
    assert.deepEqual(told, [], 'half a list says nothing')
    put(owned, `${documents}/channels/mine`, { ownerId: { stringValue: uid }, name: { stringValue: '내 채널' }, createdAt: { timestampValue: at } }); current(owned); await tick()
    assert.deepEqual(told, [['a', 'b']], 'its own is not among them')
    current(owned); await tick(); assert.equal(told.length, 1)
    // The moment a channel of mine is moved (#564) the owner's list is given without it: nothing is said, so what is written there stays.
    stream.emit('data', { documentRemove: { document: `${documents}/channels/mine`, removedTargetIds: [owned], readTime: at } }); current(owned); await tick()
    assert.equal(session.owns('mine'), false); assert.equal(told.length, 1)
    stream.emit('data', { documentDelete: { document: `${documents}/users/${uid}/subscriptions/b`, removedTargetIds: [followed], readTime: at } }); current(followed); await tick()
    assert.deepEqual(told.at(-1), ['a'])
  } finally { session.close() }
})

test('#1146 the list goes from the channels to the store, and the store\'s own copy goes with the account', () => {
  const read = (path: string): string => readFileSync(join(process.cwd(), 'src', path), 'utf8'), worker = read('main/storage/delivery-worker.ts')
  assert.match(read('main/accounts/session.ts'), /ids => this\.channelsListed\(ids\)\)/)
  assert.match(worker, /case 'channel-drafts-listed': \{\n\s+const ids = command\.ids\.map\(identifier\)\n.*channelsListed\(db, ids\)\) \{ blankCommentDrafts\(db, id\); dropPostEdit\(db, id\) \}/)
  assert.equal(worker.split('DELETE FROM listed_channels;').length - 1, 2, 'both places that empty the store')
})
