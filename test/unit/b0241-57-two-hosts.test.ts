import assert from 'node:assert/strict'
import { test } from 'node:test'
import { channelShareCard, classifyLink, morseWebHost } from '../../src/shared/text-links'
import { channelShareURL, publicChannelLinkTarget, publicSharingLinks } from '../../src/shared/channel-share'

// Backlog #180 (review 12-05 22:5x, overnight queue §Desktop 2 — the user chose the free new address 22:5x): Morse's web links
// are read at morsemessenger.web.app as at talky-a38c3.web.app, so a link made by an app that already writes the new address
// opens inside this one. The links this app makes stay on the old address until all three read both (iOS MorseDeepLinkParsing,
// Android MorseAppLink take the same pair). Only those two hosts: a look-alike stays a web page.
const fresh = 'morsemessenger.web.app'

test('TH-1 a profile, an invite and a channel at the new address open inside the app', () => {
  assert.deepEqual(classifyLink(`https://${fresh}/u/abcdefgh`), { kind: 'profile', url: `https://${morseWebHost}/u/abcdefgh`, morseId: 'abcdefgh' })
  assert.equal(classifyLink(`https://${fresh}/i/ABCDEFGHIJKLMNOP`).kind, 'invite')
  assert.deepEqual(classifyLink(`https://${fresh}/channel/ch_1`), { kind: 'channel', url: `https://${fresh}/channel/ch_1`, channelId: 'ch_1' })
  assert.equal(classifyLink('https://MorseMessenger.Web.App/u/abcdefgh').kind, 'profile', 'a host in capitals is the same host')
  for (const other of [`https://${fresh}.example.com/u/abcdefgh`, 'https://morsemessenger.web.app.evil/u/abcdefgh', 'https://xmorsemessenger.web.app/u/abcdefgh', `http://${fresh}/u/abcdefgh`])
    assert.equal(classifyLink(other).kind, 'external', other)
})

test('TH-2 a shared channel at the new address is a card and a public link; the links made stay on the old address', () => {
  const card = channelShareCard(`📢 [채널] 채널을 공유했어요\nhttps://${fresh}/channel/ch_1`)
  assert.equal(card?.channelId, 'ch_1')
  assert.deepEqual(publicChannelLinkTarget(`https://${fresh}/channel/ch_1/post/p_2`), { channelId: 'ch_1', postId: 'p_2' })
  assert.throws(() => publicChannelLinkTarget(`https://${fresh}.example.com/channel/ch_1`))
  assert.deepEqual(publicSharingLinks(`보세요 https://${fresh}/channel/ch_1`).urls, ['https://talky-a38c3.web.app/channel/ch_1'])
  assert.equal(morseWebHost, 'talky-a38c3.web.app')
  assert.equal(channelShareURL('ch_1'), 'https://talky-a38c3.web.app/channel/ch_1')
})
