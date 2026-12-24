import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ChannelPublicPreview } from '../../src/main/accounts/channel-public-preview'
import { ChannelMembershipReader } from '../../src/main/accounts/channel-membership-info'
import { channelPreviewAnswer, closedChannelMetadata, previewMorseChannelFailure } from '../../src/main/api/channel-preview-api'
import { callableAnswer, MorseCallableFailure, noSuchFunction } from '../../src/main/network/morse-callable'
import type { WatchEvents } from '../../src/main/network/firestore-rpc'

// Review 11-30 21:0x C (A8 S-a, contracts/A8-stage3-private-channel-doc.md §3–§4; server 2-02 fe137a3c): before joining,
// a channel that is not public is shown from previewMorseChannel's answer — title, about, photo, subscriber count — and its
// document is not read, so the S-b rule (channels/{id} get only for public channels, members, the owner and admins) leaves
// the screen working. Telegram asks messages.checkChatInvite before joining and reads the channel only once in it
// (TelegramCore JoinLink.swift:174-192: chatInvite, or chatInviteAlready for a member).
const answer = { channelId: 'c1', title: '닫힌 채널', about: '소개', photoURL: 'https://firebasestorage.googleapis.com/v0/b/x/o/channel_photos%2Fc1%2Fa.jpg', subscriberCount: 12, isPublic: false, requestNeeded: true, joined: false }

test('C-1 the answer is read as the server sends it and nothing else', () => {
  const read = channelPreviewAnswer({ ...answer, ownerInfo: { publicKey: 'k' }, adminIds: ['a'] }, 'c1')
  assert.deepEqual(read, answer)
  assert.equal('ownerInfo' in read || 'adminIds' in read, false)
  assert.throws(() => channelPreviewAnswer({ ...answer, channelId: 'c2' }, 'c1'))
  assert.throws(() => channelPreviewAnswer({ ...answer, title: ' ' }, 'c1'))
  assert.throws(() => channelPreviewAnswer({ ...answer, isPublic: 'no' }, 'c1'))
  assert.equal(channelPreviewAnswer({ ...answer, subscriberCount: undefined }, 'c1').subscriberCount, null)
  const metadata = closedChannelMetadata(read)
  assert.equal(metadata.id, 'c1'); assert.equal(metadata.name, '닫힌 채널'); assert.equal(metadata.description, '소개')
  assert.equal(metadata.subscriberCount, 12); assert.equal(metadata.access, 'private'); assert.equal(metadata.tags, null)
  assert.equal(closedChannelMetadata({ ...read, requestNeeded: false }).access, 'invite')
})

test('C-2 a refusal is «not found», and nothing else is tried', () => {
  assert.equal(previewMorseChannelFailure(new MorseCallableFailure('answered', 'NOT_FOUND', '')).message, '채널을 찾지 못했습니다.')
  assert.equal(previewMorseChannelFailure(new MorseCallableFailure('answered', 'RESOURCE_EXHAUSTED', '')).message, '잠시 후 다시 시도해 주세요.')
  // A page of some other server on the way: an error too, never the document read it replaces.
  assert.equal(previewMorseChannelFailure(new MorseCallableFailure('unknown', 'UNKNOWN', '', 'non-json')).message, '채널 링크를 열지 못했습니다.')
})

function linkOwner(reply: typeof answer | null) {
  const calls: string[] = []
  const owner = Object.assign(Object.create(ChannelPublicPreview.prototype), {
    closed: false, allowed: () => true, auth: { signal: new AbortController().signal }, linkLookup: null, owner: null, value: null,
    pause: () => {},
    ask: async (channelId: string) => { calls.push(`ask:${channelId}`); return reply },
    readRoot: async (_reader: unknown, channelId: string) => { calls.push(`read:${channelId}`); return null },
    begin: (request: { channelId: string }) => { calls.push(`begin:${request.channelId}`) },
    beginAnswered: (_requestId: string, got: typeof answer) => { calls.push(`answered:${got.channelId}`) }
  })
  return { owner, calls }
}
const openLink = (owner: unknown) => (ChannelPublicPreview.prototype as unknown as { openLink(this: unknown, request: { requestId: string; url: string }): Promise<void> })
  .openLink.call(owner, { requestId: 'r1', url: 'https://talky-a38c3.web.app/channel/c1' })

test('C-3 a closed channel\'s link asks the server and never reads the channel document', async () => {
  const { owner, calls } = linkOwner(answer)
  await openLink(owner)
  assert.deepEqual(calls, ['ask:c1', 'answered:c1'])
})

test('C-4 a public channel, or one this account is in, is read as before', async () => {
  for (const reply of [{ ...answer, isPublic: true, requestNeeded: false }, { ...answer, joined: true }]) {
    const { owner, calls } = linkOwner(reply)
    await assert.rejects(openLink(owner), /채널을 찾지 못했습니다/)
    assert.deepEqual(calls, ['ask:c1', 'read:c1'], 'the document read follows the answer (the stub reads none)')
  }
})

// 12-24 (review 02:18 ①): 0.241.63 comes out before the server that has the function; every channel link would fail in it.
test('C-7 a server without the function: the channel\'s document is read, as before', async () => {
  const missing = new MorseCallableFailure('unknown', 'UNKNOWN', '', 'no-function')
  assert.equal(noSuchFunction(missing), true); assert.equal(noSuchFunction(new MorseCallableFailure('unknown', 'UNKNOWN', '', 'non-json')), false)
  assert.throws(() => callableAnswer(false, '<!DOCTYPE html><title>404 Page not found</title>', 404), (error: MorseCallableFailure) => noSuchFunction(error) && error.delivery === 'unknown')
  assert.throws(() => callableAnswer(false, JSON.stringify({ error: { status: 'NOT_FOUND', message: 'none' } }), 404), (error: MorseCallableFailure) => !noSuchFunction(error) && error.status === 'NOT_FOUND')
  const { owner, calls } = linkOwner(null)
  await assert.rejects(openLink(owner), /채널을 찾지 못했습니다/)
  assert.deepEqual(calls, ['ask:c1', 'read:c1'], 'the document read (the stub reads none)')
})

test('C-5 the join state of a closed preview watches this account\'s own records, not the channel document', () => {
  const targets: string[][] = []
  const reader = { watch: (target: { documents: { documents: string[] } }, _s: AbortSignal, events: WatchEvents) => { targets.push(target.documents.documents); void events; return () => {} } }
  const doc = { name: 'projects/morse-c79fb/databases/(default)/documents/channels/c1', fields: {} }
  const membership = new ChannelMembershipReader('me', { signal: new AbortController().signal } as never, () => ({ doc, reader: reader as never, answered: true as const }), () => {}, true)
  membership.open({ requestId: 'm1', channelId: 'c1' })
  assert.equal(targets.length, 1)
  assert.equal(targets[0]!.some(name => name.endsWith('/channels/c1')), false, 'no channel document')
  assert.ok(targets[0]!.some(name => name.endsWith('/channels/c1/joinRequests/me')), 'the join request')
})

// 2-18 -13 independent review (11-30 21:3x, finding 2): the real closed preview end to end — beginAnswered's owner and
// value, the membership reader reached through ChannelPublicPreview.membershipSource (answered), a snapshot of this
// account's own records, and the join state read from it, with no channel document named anywhere.
test('C-6 a real closed preview: ready from the answer, its join state from this account\'s records only', () => {
  const preview = new ChannelPublicPreview('me', { signal: new AbortController().signal } as never, () => true, () => {}, () => {})
  const inner = preview as unknown as { beginAnswered(requestId: string, answer: typeof answer): void; owner: { reader: { close(): void } } }
  inner.beginAnswered('r1', answer)
  const real = inner.owner.reader
  const targets: string[][] = [], seen: { events?: WatchEvents } = {}
  inner.owner.reader = { watch: (target: { documents: { documents: string[] } }, _s: AbortSignal, got: WatchEvents) => { targets.push(target.documents.documents); seen.events = got; return () => {} }, close: () => {} } as never
  real.close()
  const shown = preview.snapshot!
  assert.equal(shown.status, 'ready'); assert.equal(shown.metadata?.name, '닫힌 채널'); assert.equal(shown.metadata?.access, 'private'); assert.equal(shown.posts.length, 0)
  preview.membership.open({ requestId: 'm1', channelId: 'c1' })
  assert.equal(targets.length, 1)
  assert.equal(targets[0]!.some(name => name.endsWith('/channels/c1')), false, 'no channel document')
  const join = targets[0]!.find(name => name.endsWith('/channels/c1/joinRequests/me'))!
  seen.events!.snapshot(new Map([[join, { name: join, fields: { status: { stringValue: 'pending' } } }]]))
  const membership = preview.snapshot!.membership!
  assert.equal(membership.status, 'ready')
  assert.equal(membership.info?.joinRequest, 'pending'); assert.equal(membership.info?.owned, false); assert.equal(membership.info?.subscriber, false)
  preview.pause()
})
