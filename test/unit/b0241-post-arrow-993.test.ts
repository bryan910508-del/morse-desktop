import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import './b384-dom-stub'
import { PostShareButton, postShare } from '../../src/renderer/src/channels/post-share'
import { controller } from '../../src/renderer/src/app/ui'

// #993 (contracts/993-share-channel-post.md §1 · ㉤): the arrow beside the heart and the comments — owner, admins and subscribers, every post;
// none in a channel the operator closed, none while one of the switches is off.
const read = (path: string): string => readFileSync(`src/renderer/src/${path}`, 'utf8')
const mine = { id: 'ch1', status: 'ready' as const, owned: false, subscriptionListed: true, restricted: false, version: '1795770000:0' }, post = { id: 'p1', revision: 'a'.repeat(64) }

test('whose arrow it is: whoever is in the channel, a private one too; no one else, and no one while it is off', () => {
  assert.ok(postShare(true, 'me', mine, post)); assert.ok(postShare(true, 'me', { ...mine, owned: true, subscriptionListed: false }, post))
  for (const none of [{ ...mine, subscriptionListed: false }, { ...mine, restricted: true }, { ...mine, status: 'error' as const }, { ...mine, version: null }, null, undefined]) assert.equal(postShare(true, 'me', none, post), null)
  assert.equal(postShare(false, 'me', mine, post), null)
})

test('its press opens the box where the post is forwarded, with the channel as the list has it', () => {
  const held = controller.showLayer, shown: { props: { share: { requestId: string } } }[] = []
  Object.assign(controller, { showLayer: (render: (close: () => void) => never) => { shown.push(render(() => {})); return '' } })
  try { postShare(true, 'me', mine, post)!() } finally { Object.assign(controller, { showLayer: held }) }
  const { requestId, ...share } = shown[0]!.props.share
  assert.match(requestId, /^[0-9a-f-]{36}$/); assert.deepEqual(share, { channelId: 'ch1', channelVersion: '1795770000:0', post })
})

test('the button is drawn only where there is something to press', () => {
  const html = renderToStaticMarkup(createElement(PostShareButton, { onShare: () => {}, className: 'channel-post-comment-action', size: 18 }))
  assert.match(html, /^<button type="button" class="channel-post-comment-action" aria-label="전달" title="전달"><svg/)
  assert.equal(renderToStaticMarkup(createElement(PostShareButton, { onShare: null, className: 'x', size: 18 })), '')
})

test('after the comments in the channel, in the feed and in the full view; the public preview has none', () => {
  const section = read('channels/channel-section.tsx'), home = read('channels/channel-home.tsx'), viewer = read('channels/channel-media-viewer.tsx')
  assert.match(section, /<MessageCircle size=\{18\} \/>[^\n]*\n\s+<\/button>\n\s+<PostShareButton onShare=\{onShare\} className="channel-post-comment-action" size=\{18\} \/>\n\s+<MoreButton/)
  assert.match(section, /onShare=\{postShare\(sharesPosts, accountUid, channel, post\)\}/)
  assert.match(home, /<MessageCircle size=\{17\} \/>[^\n]*<\/button>\n\s+<PostShareButton onShare=\{share\} className="channel-home-post-action" size=\{17\} \/>\n/)
  assert.match(home, /const mine = home\.mine, shares = useSharesPosts\(accountUid\)/, 'asked once for the feed, not by each post')
  assert.match(viewer, /surface !== 'public-preview' && <div className="media-viewer-post-actions">[\s\S]*<PostShareButton onShare=\{share && \(\(\) => \{ close\(\); share\(\) \}\)\}/, 'the box stands over the chat window')
  assert.match(viewer, /surface === 'public-preview' \? null : state\?\.channels\?\.items\.find/)
})

test('the menu: «전달» on every such post, else as before; «링크 복사» stays with public posts of public channels', () => {
  const section = read('channels/channel-section.tsx')
  assert.match(section, /share \? \{ label: tr\('전달'\), icon: <Forward size=\{18\} \/>, onSelect: share \}\n\s+: sharing && \(post\.visibility === 'public' \|\| \(post\.visibility === 'subscribers' && forwardMedia && post\.forwardsAsCopy === true\)\) \? \{ label: tr\('전달'\)/)
  assert.match(section, /\n\s+sharing && post\.visibility === 'public' \? \{ label: tr\('링크 복사'\)/)
})
