import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { ChannelMembershipApi } from '../../src/main/api/channel-membership'
import { setLanguage, tr } from '../../src/shared/i18n'

// #519 · #490 (contracts/490-channel-two-types.md): an invitation may ask the owner first (channelInvites/{code}.requiresApproval, what the
// server's requestNeeded repeats, morse-channel-preview.js:76). tdesktop says «Request to Join» for a link with request_needed.
type Fields = Record<string, Record<string, unknown>>
interface World { invite?: Fields | null | 'fails'; on?: boolean | 'fails'; account?: boolean; waiting?: boolean; answer?: { status?: number; body: unknown } }
async function ask<T>(world: World, act: (api: { asksApproval(channelId: string, code: string, told?: boolean | null): Promise<boolean>; join(channelId: string, code?: string, told?: boolean | null): Promise<string> }) => Promise<T>): Promise<T> {
  const before = globalThis.fetch
  globalThis.fetch = (async () => new Response(JSON.stringify(world.answer?.body ?? {}), { status: world.answer?.status ?? 200 })) as typeof fetch
  const auth = { signal: new AbortController().signal, authorize: async () => ({ idToken: 't', appCheckToken: 'a' }) }
  const reader = () => ({ close() {}, getDocument: async (path: string) => {
    const at = path.split('/documents/')[1]!, doc = (fields: Fields) => ({ name: path, fields })
    if (at.startsWith('channelInvites/')) { if (world.invite === 'fails') throw new Error('net'); return world.invite ? doc(world.invite) : null }
    if (at === 'app_config/channel_invite_approval') { if (world.on === 'fails') throw new Error('net'); return world.on === undefined ? null : doc({ enabled: { booleanValue: world.on } }) }
    if (at === 'users/me/featureAccess/state') return world.account ? doc({ channelInviteApproval: { booleanValue: true } }) : null
    if (at.includes('/joinRequests/')) return world.waiting ? doc({ status: { stringValue: 'pending' } }) : null
    return null
  } })
  const Api = ChannelMembershipApi as unknown as new (uid: string, auth: unknown, allowed: () => void, reader: unknown) => Parameters<typeof act>[0]
  try { return await act(new Api('me', auth, () => {}, reader)) } finally { globalThis.fetch = before }
}
const plain: Fields = { channelId: { stringValue: 'ch_1' }, isActive: { booleanValue: true } }, asking: Fields = { ...plain, requiresApproval: { booleanValue: true } }
const lost = { status: 500, body: { error: { status: 'INTERNAL' } } }

test('#519-1: the button asks only for a link that needs approval, while the switch is on; anything unread is the word of today', async () => {
  const asks = (world: World): Promise<boolean> => ask(world, api => api.asksApproval('ch_1', 'Ab3dEf'))
  assert.equal(await asks({ invite: asking, on: true }), true); assert.equal(await asks({ invite: asking, account: true }), true, 'on for this account')
  assert.equal(await asks({ invite: plain, on: true }), false)
  assert.equal(await asks({ invite: asking }), false, 'the switch off'); assert.equal(await asks({ invite: asking, on: 'fails' }), false)
  assert.equal(await asks({ invite: 'fails', on: true }), false); assert.equal(await asks({ invite: null, on: true }), false)
  assert.equal(await asks({ invite: { ...asking, channelId: { stringValue: 'ch_2' } }, on: true }), false, 'a code of another channel')
  assert.equal(await asks({ invite: { ...asking, requiresApproval: { stringValue: 'true' } }, on: true }), false)
})

test('#519-2: an answer that was lost: a request seen waiting is this one when the link asks, and not known when it does not', async () => {
  const join = (world: World): Promise<string> => ask(world, api => api.join('ch_1', 'Ab3dEf'))
  assert.equal(await join({ invite: asking, waiting: true, answer: lost }), 'pending')
  assert.equal(await join({ invite: asking, waiting: false, answer: lost }), 'unconfirmed')
  assert.equal(await join({ invite: plain, waiting: true, answer: lost }), 'unconfirmed')
  assert.equal(await join({ invite: asking, answer: { body: { result: { ok: true, channelId: 'ch_1', status: 'pending' } } } }), 'pending')
})

test('#519-3: the words, and the box: asked for the shown preview only, forgotten with the link', () => {
  const words: string[] = []
  try { for (const lang of ['ko', 'en', 'ru', 'ja'] as const) { setLanguage(lang); words.push(tr('구독 요청', [], 'button')) } } finally { setLanguage('ko') }
  assert.deepEqual(words, ['구독 요청', 'Request to Join', 'Подать заявку', '参加をリクエスト'])
  const box = readFileSync('src/renderer/src/channels/channel-discovery-box.tsx', 'utf8')
  assert.match(box, /setInviteAsks\(false\)\n\s*if \(!readyChannel \|\| !invite\) return/)
  assert.match(box, /window\.morse\.channelInviteAsks\(accountUid, readyChannel, invite\)\.then\(asks => \{ if \(current\) setInviteAsks\(asks\) \}\)\.catch\(\(\) => \{\}\)/)
  // #529 (Android): a join the line stopped keeps the code, so the next press joins by the same link.
  const join = box.slice(box.indexOf('async function join()'), box.indexOf('function openFeed()'))
  assert.equal(join.match(/setInvite\(/g)?.length, 1); assert.match(join, /if \(result === 'pending'\) \{ setInvite\(null\);/)
  assert.match(readFileSync('src/main/index.ts', 'utf8'), /handle\('channel-invite-asks', async \(uid, channelId, invite\) => \{/)
})

test('#1215 §5: what the server said of the link goes before the link\'s own document, which stays as it was made when the channel\'s way changes', async () => {
  const asks = (world: World, told: boolean | null): Promise<boolean> => ask(world, api => api.asksApproval('ch_1', 'Ab3dEf', told)), join = (world: World, told: boolean | null): Promise<string> => ask(world, api => api.join('ch_1', 'Ab3dEf', told))
  assert.equal(await asks({ invite: plain, on: true }, true), true); assert.equal(await asks({ invite: asking, on: true }, false), false); assert.equal(await asks({ invite: 'fails', on: true }, true), true, 'the document is not read for it')
  assert.equal(await asks({ invite: plain, on: false }, true), false, 'the switch off'); assert.equal(await asks({ invite: asking, on: true }, null), true, 'no such answer: the document')
  assert.equal(await join({ invite: plain, waiting: true, answer: lost }, true), 'pending'); assert.equal(await join({ invite: asking, waiting: true, answer: lost }, false), 'unconfirmed')
})
