import assert from 'node:assert/strict'
import { test } from 'node:test'
import { channelShareCard, classifyLink, morseWebHost } from '../../src/shared/text-links'
import { channelShareURL, publicChannelLinkTarget, publicSharingLinks } from '../../src/shared/channel-share'
import { legalPageURL } from '../../src/shared/legal-links'
import { profileShareURL } from '../../src/renderer/src/boxes/profile-share-box'

// Backlog #180 (review 12-05 22:5x, overnight queue §Desktop 2 — the user chose the free new address 22:5x): Morse's web links
// are read at morsemessenger.web.app as at talky-a38c3.web.app. Since all three released apps read both (review 12-26 08:33), the
// links this app makes are at the new address, and one made before still opens here (iOS MorseDeepLinkParsing, Android
// MorseAppLink take the same pair). Only those two hosts: a look-alike stays a web page.
const fresh = 'morsemessenger.web.app', first = 'talky-a38c3.web.app'

test('TH-1 a profile, an invite and a channel at the new address open inside the app', () => {
  assert.deepEqual(classifyLink(`https://${fresh}/u/abcdefgh`), { kind: 'profile', url: `https://${morseWebHost}/u/abcdefgh`, morseId: 'abcdefgh' })
  assert.equal(classifyLink(`https://${fresh}/i/ABCDEFGHIJKLMNOP`).kind, 'invite')
  assert.deepEqual(classifyLink(`https://${fresh}/channel/ch_1`), { kind: 'channel', url: `https://${fresh}/channel/ch_1`, channelId: 'ch_1' })
  assert.equal(classifyLink('https://MorseMessenger.Web.App/u/abcdefgh').kind, 'profile', 'a host in capitals is the same host')
  for (const other of [`https://${fresh}.example.com/u/abcdefgh`, 'https://morsemessenger.web.app.evil/u/abcdefgh', 'https://xmorsemessenger.web.app/u/abcdefgh', `http://${fresh}/u/abcdefgh`])
    assert.equal(classifyLink(other).kind, 'external', other)
})

test('TH-2 a shared channel at the new address is a card and a public link; the links made are at the new one', () => {
  const card = channelShareCard(`📢 [채널] 채널을 공유했어요\nhttps://${fresh}/channel/ch_1`)
  assert.equal(card?.channelId, 'ch_1')
  assert.deepEqual(publicChannelLinkTarget(`https://${fresh}/channel/ch_1/post/p_2`), { channelId: 'ch_1', postId: 'p_2' })
  assert.throws(() => publicChannelLinkTarget(`https://${fresh}.example.com/channel/ch_1`))
  assert.deepEqual(publicSharingLinks(`보세요 https://${fresh}/channel/ch_1`).urls, [`https://${fresh}/channel/ch_1`])
  assert.equal(morseWebHost, fresh)
  assert.equal(channelShareURL('ch_1'), `https://${fresh}/channel/ch_1`)
  assert.equal(profileShareURL('abcdefgh'), `https://${fresh}/u/abcdefgh`)
  assert.equal(legalPageURL('privacy', 'ko'), `https://${fresh}/privacy/ko/`)
})

test('TH-4 a link pasted from before the move is known as it was: a profile, an invite, a channel, its post and its card', () => {
  assert.deepEqual(classifyLink(`https://${first}/u/abcdefgh`), { kind: 'profile', url: `https://${fresh}/u/abcdefgh`, morseId: 'abcdefgh' })
  assert.deepEqual(classifyLink(`https://${first}/i/ABCDEFGHIJKLMNOP`), { kind: 'invite', url: `https://${first}/i/ABCDEFGHIJKLMNOP` })
  assert.deepEqual(classifyLink(`https://${first}/channel/ch_1/post/p_2`), { kind: 'channel', url: `https://${first}/channel/ch_1/post/p_2`, channelId: 'ch_1' })
  for (const host of [first, fresh]) {
    assert.deepEqual(publicChannelLinkTarget(`https://${host}/channel/ch_1/post/p_2?invite=Ab3dEf`), { channelId: 'ch_1', postId: 'p_2', inviteCode: 'Ab3dEf' }, host)
    assert.equal(channelShareCard(`📢 [채널] 채널을 공유했어요\nhttps://${host}/channel/ch_1`)?.channelId, 'ch_1', host)
    assert.deepEqual(publicSharingLinks(`https://${host}/channel/ch_1`).urls, [`https://${fresh}/channel/ch_1`], host)
  }
})
