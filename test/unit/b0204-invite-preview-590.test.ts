import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ChannelPublicPreview } from '../../src/main/accounts/channel-public-preview'
import { publicChannelLinkRequest } from '../../src/shared/channel-share'

// #590 (review 12-23): a private channel's invitation opened by someone not in it said «채널을 찾지 못했습니다». The server shows a
// closed channel to who holds its invitation (previewMorseChannel's inviteCode, morse-channel-preview.js:46), and this app asked
// by the plain address and left the code out. tdesktop asks messages.checkChatInvite by the link's hash (api_chat_invite.cpp).
const link = 'https://talky-a38c3.web.app/channel/ch_1'
async function asked(url: string): Promise<{ bodies: unknown[]; shown: string[] }> {
  const bodies: unknown[] = [], shown: string[] = [], before = globalThis.fetch
  globalThis.fetch = (async (_url: unknown, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as { data: { inviteCode?: string } }; bodies.push(body.data)
    return body.data.inviteCode === 'Ab3dEf'
      ? new Response(JSON.stringify({ result: { channelId: 'ch_1', title: '닫힌 채널', about: '', photoURL: '', subscriberCount: 3, isPublic: false, requestNeeded: false, joined: false } }), { status: 200 })
      : new Response(JSON.stringify({ error: { status: 'NOT_FOUND', message: 'x' } }), { status: 404 })
  }) as typeof fetch
  try {
    const auth = { signal: new AbortController().signal, authorize: async () => ({ idToken: 't', appCheckToken: 'a' }) }
    const preview = new ChannelPublicPreview('me', auth as never, () => true, () => {}, () => {})
    Object.assign(preview, { beginAnswered: (_id: string, got: { title: string }) => { shown.push(got.title) } })
    // As it goes: the window's request, then the main process reading it once more.
    const request = publicChannelLinkRequest(JSON.parse(JSON.stringify(publicChannelLinkRequest({ requestId: 'r1', url }))))
    await preview.openLink(request).catch((error: Error) => { shown.push(`! ${error.message}`) })
    return { bodies, shown }
  } finally { globalThis.fetch = before }
}

test('#590 an invitation shows the closed channel it opens', async () => {
  assert.deepEqual(await asked(`${link}?invite=Ab3dEf`), { bodies: [{ channelId: 'ch_1', inviteCode: 'Ab3dEf' }], shown: ['닫힌 채널'] })
})

test('#590 without a code, or with one that ended, nothing is told of it', async () => {
  assert.deepEqual(await asked(link), { bodies: [{ channelId: 'ch_1' }], shown: ['! 채널을 찾지 못했어요.'] })
  assert.deepEqual(await asked(`${link}?invite=Old`), { bodies: [{ channelId: 'ch_1', inviteCode: 'Old' }], shown: ['! 채널을 찾지 못했어요.'] })
  assert.throws(() => publicChannelLinkRequest({ requestId: 'r1', url: link, inviteCode: 'a b' }))
})

test('#1215 §5: what the server said of joining by it is kept for that invitation alone, and goes with the preview', async () => {
  const before = globalThis.fetch; let needed = true
  globalThis.fetch = (async () => new Response(JSON.stringify({ result: { channelId: 'ch_1', title: '닫힌 채널', about: '', photoURL: '', subscriberCount: 3, isPublic: false, requestNeeded: needed, joined: false } }), { status: 200 })) as typeof fetch
  try {
    const preview = new ChannelPublicPreview('me', { signal: new AbortController().signal, authorize: async () => ({ idToken: 't', appCheckToken: 'a' }) } as never, () => true, () => {}, () => {})
    await preview.openLink(publicChannelLinkRequest({ requestId: 'r1', url: `${link}?invite=Ab3dEf` }))
    assert.deepEqual([preview.invitationAsks('ch_1', 'Ab3dEf'), preview.invitationAsks('ch_1', 'Other1'), preview.invitationAsks('ch_2', 'Ab3dEf')], [true, null, null])
    needed = false; await preview.openLink(publicChannelLinkRequest({ requestId: 'r2', url: `${link}?invite=Ab3dEf` })); assert.equal(preview.invitationAsks('ch_1', 'Ab3dEf'), false)
    preview.dismiss('r2'); assert.equal(preview.invitationAsks('ch_1', 'Ab3dEf'), null); await preview.close()
  } finally { globalThis.fetch = before }
})
