import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PersonalChannels } from '../../src/main/accounts/personal-channel'
import { previewMorseChannelFailure } from '../../src/main/api/channel-preview-api'
import { MorseCallableFailure } from '../../src/main/network/morse-callable'

// Review 12-01 02:1x ② (contracts/A8-stage3-private-channel-doc.md 덧 · 덧 2, 2-18): another person's profile card for
// their personal channel asks previewMorseChannel first; a closed channel this account is not in is drawn from the answer
// (name, subscribers, photo; no post line, which only members read) and its document is not read, so the S-b rule leaves
// the card working; not-found hides the card. The account's own card, a public channel and one it is in read the
// document as before. The owner is the profile's person: the server copies personalChannelId into a public profile only
// while that person owns the channel (A7 §3-1). Telegram reads a person's channel with their full profile and draws what
// the server answers (users.getFullUser personal_channel_id → the channel as the server gives it).
const closed = { channelId: 'pc1', title: '닫힌 개인 채널', about: '', photoURL: 'https://firebasestorage.googleapis.com/v0/b/x/o/channel_photos%2Fpc1%2Fa.jpg', subscriberCount: 7, isPublic: false, requestNeeded: true, joined: false }

function channels(reply: (channelId: string) => Promise<typeof closed | null>) {
  const calls: string[] = []
  // The card's read ends with its second publish (the first is its opening).
  let settle: () => void = () => {}, published = 0
  const settled = Promise.race([new Promise<void>(resolve => { settle = resolve }),
    new Promise<void>((_, reject) => setTimeout(() => reject(new Error('the card never settled')), 5000).unref())])
  const auth = { signal: new AbortController().signal, authorize: async () => { calls.push('document'); throw new Error('no reads here') } }
  const owner = Object.assign(Object.create(PersonalChannels.prototype), {
    uid: 'me', auth, cards: [], owned: null, locked: false, closed: false,
    avatars: { prune: () => {}, snapshot: () => null },
    changed: () => { if (++published === 2) settle() },
    ask: async (channelId: string) => { calls.push(`ask:${channelId}`); return await reply(channelId) }
  }) as { openCard(request: { requestId: string; profileUid: string; channelId: string }): void; snapshot: { cards: { status: string; channel: { name: string; subscriberCount: number } | null; post: unknown }[] } | null }
  return { owner, calls, settled }
}
const card = (profileUid: string) => ({ requestId: 'r1', profileUid, channelId: 'pc1' })

test('P-1 a closed channel on another person\'s profile is drawn from the answer, its document not read', async () => {
  const { owner, calls, settled } = channels(async () => closed)
  owner.openCard(card('them')); await settled
  assert.deepEqual(calls, ['ask:pc1'])
  const shown = owner.snapshot!.cards[0]!
  assert.equal(shown.status, 'ready')
  assert.deepEqual(shown.channel && { name: shown.channel.name, subscriberCount: shown.channel.subscriberCount }, { name: '닫힌 개인 채널', subscriberCount: 7 })
  assert.equal(shown.post, null)
})

test('P-2 not found hides the card', async () => {
  const { owner, calls, settled } = channels(async () => { throw previewMorseChannelFailure(new MorseCallableFailure('answered', 'NOT_FOUND', '')) })
  owner.openCard(card('them')); await settled
  assert.deepEqual(calls, ['ask:pc1'])
  assert.equal(owner.snapshot!.cards[0]!.status, 'hidden')
})

test('P-3 a public channel or one this account is in, and the account\'s own card, read the document as before', async () => {
  for (const [profileUid, reply, asked] of [['them', { ...closed, isPublic: true, requestNeeded: false }, true], ['them', { ...closed, joined: true }, true], ['me', closed, false]] as const) {
    const { owner, calls, settled } = channels(async () => reply)
    owner.openCard(card(profileUid)); await settled
    assert.deepEqual(calls, asked ? ['ask:pc1', 'document'] : ['document'], profileUid)
  }
})

test('P-4 any other failure of the question is the card\'s error, never the document read', async () => {
  const { owner, calls, settled } = channels(async () => { throw previewMorseChannelFailure(new MorseCallableFailure('unknown', 'UNKNOWN', '', 'non-json')) })
  owner.openCard(card('them')); await settled
  assert.deepEqual(calls, ['ask:pc1'])
  assert.equal(owner.snapshot!.cards[0]!.status, 'error')
})

// 12-24 (review 02:18 ①): a server without the function (previewMorseChannel answers null) — the card reads the document as before.
test('P-5 a server without the function: the document is read', async () => {
  const { owner, calls, settled } = channels(async () => null)
  owner.openCard(card('them')); await settled
  assert.deepEqual(calls, ['ask:pc1', 'document'])
})
