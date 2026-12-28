// Carried from the line after March (tests of 357a49628), for today's reading of a channel's link: any query but the invitation is passed over.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { publicChannelLinkTarget } from '../../src/shared/channel-share'
import { classifyLink } from '../../src/shared/text-links'

// Decide-86 L2 · I1 (gaps-77 L2 · gaps-80 I1): a channel link with a trailing «/» was refused and a profile link with a tracking query (utm_*) from a
// web page went to the browser. iOS reads the path and the invite only (MorseDeepLinkParsing.swift:51-84 · :114-129).
const host = 'https://talky-a38c3.web.app'
test('a channel link with one trailing slash opens the channel', () => {
  assert.deepEqual(publicChannelLinkTarget(`${host}/channel/c1/`), { channelId: 'c1', postId: null })
  assert.deepEqual(publicChannelLinkTarget(`${host}/channel/c1/?utm_source=x`), { channelId: 'c1', postId: null })
  assert.deepEqual(publicChannelLinkTarget(`${host}/channel/c1/post/p1/?invite=Ab-9_x&utm_campaign=z`), { channelId: 'c1', postId: 'p1', inviteCode: 'Ab-9_x' })
  assert.deepEqual(publicChannelLinkTarget(`${host}/channel/c1`), { channelId: 'c1', postId: null })
  for (const bad of ['/channel/c1//', '/channel/c1/#f', '/channel//', '/channel/', '/channel/a/../c1/', '/channel/c1/post/']) assert.throws(() => publicChannelLinkTarget(host + bad), bad)
})
test('a profile link keeps its person through utm_*, and through nothing else', () => {
  assert.equal(classifyLink(`${host}/u/abcd2345/`).kind, 'profile')
  assert.equal(classifyLink(`${host}/u/abcd2345?utm_source=x&utm_medium=y`).kind, 'profile')
  for (const other of ['?ref=x', '?utm_source=x&ref=y', '#x', '?utm_source=x#y']) assert.equal(classifyLink(`${host}/u/abcd2345${other}`).kind, 'external', other)
})
