import assert from 'node:assert/strict'
import test from 'node:test'
import { ChannelDiscussionJoin } from '../../src/main/accounts/channel-discussion-join'
import { ChannelJoinDecisions } from '../../src/main/accounts/channel-join-decisions'
import { documents, ReadFailure, type FirestoreDocument } from '../../src/main/network/firestore-values'

// #840: the two records whose check gave only words now give an outcome too, so what became of them can be told.
const auth = { signal: new AbortController().signal } as never, id = '11111111-1111-4111-8111-111111111111'
const doc = (path: string, fields: Record<string, unknown>): FirestoreDocument => ({ name: `${documents}/${path}`, fields, createTime: { seconds: '1', nanos: 0 }, updateTime: { seconds: '1', nanos: 0 } } as unknown as FirestoreDocument)
const reads = (held: Record<string, FirestoreDocument | Error>) => () => ({ getDocument: async (path: string) => { const value = held[path.slice(documents.length + 1)]; if (value instanceof Error) throw value; return value ?? null }, close: () => {} })

test('joining a discussion: in it, not in it (the server refuses its reading), or not told', async () => {
  const pending = { id, channelId: 'c1', chatId: 'd1', version: '1:0', title: 't', state: 'submitted' }
  const at = async (value: FirestoreDocument | Error) => {
    const record = new ChannelDiscussionJoin('me', auth, () => {}, () => {}, async () => pending as never, () => {}, reads({ 'chats/d1': value }))
    await record.refresh(); await record.action({ id, state: 'submitted', action: 'check' })
    const seen = record.snapshot.observation!; assert.ok(seen.observedAt > 0); assert.equal(seen.message, record.snapshot.message)
    await record.refresh(); assert.equal(record.snapshot.observation, null, 'an earlier check is not taken for the next')
    return seen.outcome
  }
  const names = (uids: string[]) => ({ arrayValue: { values: uids.map(uid => ({ stringValue: uid })) } })
  const room = (uids: string[]) => doc('chats/d1', { isChannelDiscussion: { booleanValue: true }, channelId: { stringValue: 'c1' }, type: { stringValue: 'group' }, isGroup: { booleanValue: true }, participantUids: names(uids), participantInfo: { mapValue: { fields: {} } }, lastMessageAt: { timestampValue: { seconds: '1', nanos: 0 } }, createdAt: { timestampValue: { seconds: '1', nanos: 0 } } })
  assert.equal(await at(room(['me', 'you', 'they'])), 'joined')
  assert.equal(await at(new ReadFailure('permission', 'PERMISSION_DENIED')), 'absent')
  assert.equal(await at(new ReadFailure('permission', 'UNAUTHENTICATED')), 'unavailable')
  assert.equal(await at(new ReadFailure('network', 'UNAVAILABLE')), 'unavailable')
})

test('a join request: decided as asked, the other way, still waiting, or not told', async () => {
  const at = async (approved: boolean, status: string | null, subscribed = false, owner = 'me') => {
    const pending = { id, channelId: 'c1', version: '1:0', title: 't', userId: 'you', requestVersion: '1:0', approved, state: 'submitted' }
    const record = new ChannelJoinDecisions('me', auth, () => {}, () => {}, () => {}, async () => pending as never, () => {}, reads({ 'channels/c1': doc('channels/c1', { ownerId: { stringValue: owner } }),
      ...(status ? { 'channels/c1/joinRequests/you': doc('channels/c1/joinRequests/you', { status: { stringValue: status } }) } : {}), ...(subscribed ? { 'channels/c1/subscribers/you': doc('channels/c1/subscribers/you', {}) } : {}) }))
    await record.refresh(); await record.action({ id, state: 'submitted', action: 'check' }); return record.snapshot.observation!.outcome
  }
  assert.deepEqual([await at(true, 'approved'), await at(true, 'pending', true), await at(true, null, true), await at(false, 'denied')], ['done', 'done', 'done', 'done'])
  assert.deepEqual([await at(true, 'denied'), await at(false, 'approved')], ['other', 'other'])
  assert.deepEqual([await at(true, 'pending'), await at(false, 'pending')], ['waiting', 'waiting'])
  assert.deepEqual([await at(true, null), await at(true, 'pending', false, 'someone')], ['unavailable', 'unavailable'])
})
