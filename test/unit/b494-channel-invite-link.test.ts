import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as share from '../../src/shared/channel-share'
import { classifyLink, schemeLinkTarget } from '../../src/shared/text-links'
import { ChannelMembershipApi } from '../../src/main/api/channel-membership'
import { maskReportText } from '../../src/main/platform/problem-report'

// #494 (reports/desktop/2026-12-21-494-channel-invite-link.md): the phones share a channel's invitation as
// https://talky-a38c3.web.app/channel/{id}?invite={code} (iOS ChannelDetailView.swift:2081, Android ChannelInvite.kt:27), and
// this app refused any channel address with a query. tdesktop: a t.me/+hash opens CheckChatInvite's preview, and its button
// joins by that hash (api_chat_invite.cpp:669, :115).
const link = 'https://talky-a38c3.web.app/channel/ch_1?invite=Ab3dEf'
const made = link.replace('talky-a38c3', 'morsemessenger') // backlog #180: what this app writes itself is at the new address

test('an invitation address opens its channel, the code kept beside it', () => {
  assert.deepEqual(share.publicChannelLinkTarget(link), { channelId: 'ch_1', postId: null, inviteCode: 'Ab3dEf' })
  assert.deepEqual(share.publicChannelLinkTarget('https://morsemessenger.web.app/channel/ch_1/post/p_2?invite=Ab-9_x'), { channelId: 'ch_1', postId: 'p_2', inviteCode: 'Ab-9_x' })
  // What a phone does with a code it cannot read, or a query that is none of ours: the channel opens (MorseDeepLinkParsing.swift:64-73).
  for (const query of ['?invite=', '?invite=a%20b', `?invite=${'a'.repeat(129)}`, '?utm_source=x'])
    assert.deepEqual(share.publicChannelLinkTarget(`https://talky-a38c3.web.app/channel/ch_1${query}`), { channelId: 'ch_1', postId: null }, query)
  for (const bad of ['https://evil.example/channel/ch_1?invite=Ab3dEf', 'http://talky-a38c3.web.app/channel/ch_1?invite=Ab3dEf', `${link}#x`, 'https://talky-a38c3.web.app/u/ch_1?invite=Ab3dEf'])
    assert.throws(() => share.publicChannelLinkTarget(bad), bad)
})

test('the preview is asked for by the plain address; a list of plain addresses leaves an invitation out', () => {
  assert.equal(share.publicChannelLinkRequest({ requestId: 'r1', url: link }).url, 'https://morsemessenger.web.app/channel/ch_1')
  assert.deepEqual(share.publicSharingLinks(`보세요 ${link} https://talky-a38c3.web.app/channel/ch_2`).urls, ['https://morsemessenger.web.app/channel/ch_2'])
})

test('the app-scheme form carries the code to the same address, and nothing else', () => {
  assert.equal(schemeLinkTarget('morse://channel/ch_1?invite=Ab3dEf'), made)
  assert.equal(schemeLinkTarget('talky://channel/ch_1/post/p_2?invite=Ab3dEf'), 'https://morsemessenger.web.app/channel/ch_1/post/p_2?invite=Ab3dEf')
  assert.deepEqual(classifyLink(schemeLinkTarget('morse://channel/ch_1?invite=Ab3dEf')!), { kind: 'channel', url: made, channelId: 'ch_1' })
  for (const bad of ['morse://channel/ch_1?invite=', 'morse://channel/ch_1?invite=a%20b', 'morse://channel/ch_1?x=1', 'morse://channel/ch_1?invite=Ab3dEf&x=1', 'morse://channel/ch_1?invite=Ab3dEf#x',
    'morse://user/abcd2345?invite=Ab3dEf', 'morse://i/abcdefgh12345678?invite=Ab3dEf']) assert.equal(schemeLinkTarget(bad), null, bad)
})

type Fields = Record<string, Record<string, unknown>>
async function joined(channelId: string, code: string | undefined, invite: Fields | null | 'fails', answer: { status?: number; body: unknown }): Promise<{ result: string; bodies: unknown[]; reads: string[] }> {
  const bodies: unknown[] = [], reads: string[] = [], before = globalThis.fetch
  globalThis.fetch = (async (_url: unknown, init: RequestInit) => { bodies.push(JSON.parse(String(init.body))); return new Response(JSON.stringify(answer.body), { status: answer.status ?? 200 }) }) as typeof fetch
  const auth = { signal: new AbortController().signal, authorize: async () => ({ idToken: 't', appCheckToken: 'a' }) }
  const reader = () => ({ close() {}, getDocument: async (path: string) => { reads.push(path.split('/documents/')[1]!); if (invite === 'fails') throw new Error('net'); return path.includes('/joinRequests/') ? { name: path, fields: { status: { stringValue: 'pending' } } } : path.includes('/channelInvites/') && invite ? { name: path, fields: invite } : null } })
  try {
    const Api = ChannelMembershipApi as unknown as new (uid: string, auth: unknown, allowed: () => void, reader: unknown) => { join(channelId: string, code?: string): Promise<string> }
    const result = await new Api('me', auth, () => {}, reader).join(channelId, code).catch((error: Error) => `! ${error.message}`)
    return { result, bodies, reads }
  } finally { globalThis.fetch = before }
}
const good: Fields = { channelId: { stringValue: 'ch_1' }, isActive: { booleanValue: true } }
const ok = { body: { result: { ok: true, channelId: 'ch_1', status: 'joined' } } }
const refused = { status: 403, body: { error: { status: 'PERMISSION_DENIED', message: 'x' } } }
const expired = '! 초대 링크를 열지 못했어요. 링크를 다시 확인해 주세요.', restricted = '! 채널을 구독할 수 없어요. 채널이 없어졌거나 구독이 제한됐어요.'

test('joining sends the code; without one the request is as before', async () => {
  const invited = await joined('ch_1', 'Ab3dEf', good, ok)
  assert.deepEqual([invited.result, invited.bodies, invited.reads], ['joined', [{ data: { channelId: 'ch_1', inviteCode: 'Ab3dEf' } }], ['channelInvites/Ab3dEf']])
  const plain = await joined('ch_1', undefined, null, ok)
  assert.deepEqual([plain.result, plain.bodies, plain.reads], ['joined', [{ data: { channelId: 'ch_1' } }], []])
  assert.equal((await joined('ch_1', 'Ab3dEf', good, { body: { result: { ok: true, channelId: 'ch_1', status: 'pending' } } })).result, 'pending')
})

// The server joins the channel the code names, whatever channel the request names (morse-release-authority.js channelMembership).
test('a code of another channel is never sent; one that cannot be read is not either', async () => {
  const other = await joined('ch_1', 'Ab3dEf', { ...good, channelId: { stringValue: 'ch_2' } }, ok)
  assert.deepEqual([other.result, other.bodies], [expired, []])
  const unread = await joined('ch_1', 'Ab3dEf', 'fails', ok)
  assert.deepEqual([unread.result, unread.bodies], ['! 채널을 구독하지 못했어요.', []])
})

test('a refusal says the link when the invitation is over, the channel when it is not', async () => {
  const over: (Fields | null)[] = [null, { ...good, isActive: { booleanValue: false } }, { ...good, expiresAt: { timestampValue: { seconds: '1', nanos: 0 } } }, { ...good, maxUses: { integerValue: '1' }, usedCount: { integerValue: '1' } }]
  for (const invite of over) assert.equal((await joined('ch_1', 'Ab3dEf', invite, refused)).result, expired)
  assert.equal((await joined('ch_1', 'Ab3dEf', good, refused)).result, restricted)
  // Someone subscribed already is answered «joined» with an old link too, so the server is still asked.
  assert.equal((await joined('ch_1', 'Ab3dEf', over[1]!, ok)).result, 'joined')
})

test('an answer that was lost is not told as a request waiting when an invitation was used', async () => {
  const lost = await joined('ch_1', 'Ab3dEf', good, { status: 500, body: { error: { status: 'INTERNAL' } } })
  assert.equal(lost.result, 'unconfirmed')
})

test('the code is hidden in what a problem report carries', () => {
  assert.equal(maskReportText(`open ${link}`), 'open https://talky-a38c3.web.app/channel/ch_1?invite=[가림]')
  assert.equal(maskReportText('morse://channel/ch_1?x=1&invite=Ab3dEf'), 'morse://channel/ch_1?x=1&invite=[가림]')
})

test('the box keeps the code only for its own join, and an invitation joins past a waiting request', () => {
  const box = readFileSync('src/renderer/src/channels/channel-discovery-box.tsx', 'utf8')
  assert.match(box, /setInvite\(publicChannelLinkTarget\(link\)\.inviteCode \?\? null\)/)
  assert.match(box, /window\.morse\.joinChannel\(accountUid, channelId, invite \?\? undefined\)/)
  assert.match(box, /const waiting = requested && \(!invite \|\| inviteAsks\)\n/)
  assert.match(box, /disabled=\{joining \|\| waiting\}[^\n]*\{waiting \? tr\('승인 대기 중'\) : inviteAsks \? tr\('구독 요청', \[\], 'button'\) : tr\('구독', \[\], 'join'\)\}/)
  assert.match(box, /if \(result === 'pending'\) \{ setInvite\(null\); /, 'an invitation that asked for approval waits as any request')
  assert.match(box, /function openRow[^}]*setInvite\(null\)/, 'a channel found by search is not joined by the last link')
  const main = readFileSync('src/main/index.ts', 'utf8')
  assert.match(main, /channel = identifier\(channelId\), code = channelInviteCode\(invite\)\n[^\n]*\n\s+return session\.channelMembershipApi\.join\(channel, code, code === undefined \? null : session\.channelPublicPreview\.invitationAsks\(channel, code\)\)/)
  assert.match(readFileSync('src/preload/index.ts', 'utf8'), /joinChannel: \(uid, channelId, invite\) => ipcRenderer\.invoke\('morse:join-channel', uid, channelId, invite\)/)
  assert.equal(typeof (share as Record<string, unknown>).channelInviteCode, 'function')
})
