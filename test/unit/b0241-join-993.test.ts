import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ChannelJoinRequestsReader } from '../../src/main/accounts/channel-join-requests'
import { ChannelMembershipApi } from '../../src/main/api/channel-membership'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'

// #993 ㉢ · ㉦: too many requests to join says so, not that the channel is gone; and the owner does not see the requests of people the owner blocked.
const auth = { signal: new AbortController().signal, storageScope: 's:1', authorize: async () => ({ idToken: 'i', appCheckToken: 'a', expiresAt: Date.now() + 3600000 }) }

test('too many requests to join: «잠시 후», and nothing about the channel', async () => {
  const real = globalThis.fetch
  try {
    globalThis.fetch = (async () => new Response(JSON.stringify({ error: { status: 'RESOURCE_EXHAUSTED', message: 'x', details: { reason: 'rate-limited' } } }), { status: 429 })) as typeof fetch
    await assert.rejects(new ChannelMembershipApi('u1', auth as never, () => {}).join('ch1'), { message: '요청이 많아요. 잠시 후 다시 시도해 주세요.' })
  } finally { globalThis.fetch = real }
})

test('a request from someone the owner blocked is not listed; unblocked, it is there again', () => {
  const str = (value: string) => ({ stringValue: value }), root = `${documents}/channels/ch1`
  let events: { snapshot(rows: Map<string, FirestoreDocument>): void } | null = null, blocked: readonly string[] | null = null
  const reader = { watch: (_target: unknown, _signal: unknown, given: typeof events) => { events = given; return () => {} } }
  const list = new ChannelJoinRequestsReader('owner', { signal: new AbortController().signal } as never, () => ({ doc: { name: root, fields: { ownerId: str('owner') } }, reader }) as never, () => {})
  list.blocked = () => blocked
  list.open({ requestId: 'r', channelId: 'ch1' })
  const row = (uid: string): [string, FirestoreDocument] => { const name = `${root}/joinRequests/${uid}`; return [name, { name, fields: { status: str('pending'), displayName: str(uid) }, updateTime: '' } as unknown as FirestoreDocument] }
  events!.snapshot(new Map([row('a'), row('b')]))
  const shown = (): string[] => list.snapshot!.rows.map(item => item.uid)
  assert.deepEqual(shown(), ['a', 'b'], 'the blocked list not read yet')
  blocked = ['b']; assert.deepEqual(shown(), ['a'])
  blocked = []; assert.deepEqual(shown(), ['a', 'b'])
})
