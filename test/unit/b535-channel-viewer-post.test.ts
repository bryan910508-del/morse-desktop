import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { opened, resized, zoomToScreenLevel } from '../../src/renderer/src/media/viewer-zoom'

// #535 (backlog 535, review 12-22 19:5x «♥ · 댓글 넣음»): a channel post seen whole is drawn as iOS 1.0.34 draws it
// (reports/ios/2026-12-22-535-fixed-trio.png) — the channel's picture, name and time, then the words, then ♥ and comments,
// in a block of fixed place at the bottom; the media centred between the top row and that block, a reel (≤ 0.57) set down
// on the block with black only above it, never cut. The chat's own photo viewer stays as it is.
const viewer = readFileSync('src/renderer/src/channels/channel-media-viewer.tsx', 'utf8')
const css = readFileSync('src/renderer/src/styles/info.css', 'utf8')

test('#535 the block at the bottom: picture · name · time, the words, then ♥ and comments', () => {
  assert.match(viewer, /<footer className="media-viewer-post"/)
  assert.match(viewer, /<ChannelAvatar channel=\{\{ id: channelId, name: title, avatar: channelAvatar \}\} size=\{36\} \/>/)
  assert.match(viewer, /className="media-viewer-post-author"[\s\S]*?<strong className="ellipsis">\{title\}<\/strong>[\s\S]*?relativeTime\(positionMilliseconds\(post\.position\)\)/)
  assert.match(viewer, /\{post\.text && <PostWords accountUid=\{accountUid\} text=\{post\.text\}/)
  assert.match(viewer, /className=\{`media-viewer-post-action\$\{likes\.selected \? ' liked' : ''\}`\}[^>]*aria-pressed=\{likes\.selected === true\}/)
  assert.match(viewer, /aria-label=\{tr\('댓글'\)\}/)
  assert.doesNotMatch(viewer, /media-viewer-caption/, 'the words have their place in the block now')
})

test('#535 ♥ goes through the device queue as the channel\'s own heart does; 댓글 opens the post\'s comments', () => {
  assert.match(viewer, /likeView\(\{ selected: live\.likes\.selected, count: live\.likes\.count \}, operations, post\.id\)/)
  assert.match(viewer, /enqueueChannelOperation\(accountUid, \{ kind: 'post-like', id: crypto\.randomUUID\(\), channelId, postId: post\.id, liked: !likes\.selected \}\)/)
  assert.match(viewer, /onClick=\{\(\) => \{ close\(\); if \(post\.from\) openChannelOrPreview\(accountUid, channelId, post\.from\.listed, post\.id\); if \(post\.from\?\.listed !== false\) openComments\(channelId, post\.id\) \}\}/)
  assert.match(viewer, /commentCountFor\(accountUid, channelId, post\.id, live\?\.commentCount \?\? card\?\.commentCount \?\? null\)/)
})

test('#535 the top row keeps only where you are (n / all) and the buttons; the name moved down', () => {
  assert.match(viewer, /<div className="media-viewer-meta">\{items\.length > 1 \? <span>\{position \+ 1\} \/ \{items\.length\}<\/span> : null\}<\/div>/)
})

test('#535 the media between the top row and the block; a reel ends on the ♥ row, black only above', () => {
  assert.match(viewer, /const tall = Boolean\(item\?\.width && item\.height && item\.width \/ item\.height <= 0\.57\)/)
  assert.match(viewer, /data-tall=\{tall \|\| undefined\}/)
  assert.match(css, /\.media-viewer\[data-tall\] \.media-viewer-stage \{[^}]*align-items: flex-end;[^}]*padding-bottom: 0/)
  assert.match(css, /\.media-viewer-post \{[^}]*flex: none;/)
  assert.match(css, /\.media-viewer-post-author \{[^}]*height: 44px/, 'the name block one line high, so nothing moves with the post')
  assert.match(css, /\.media-viewer-post-text \{[^}]*-webkit-line-clamp: 1/, '#992: one line of the words')
})

test('#535 the chat\'s photo viewer is not touched', () => {
  assert.doesNotMatch(readFileSync('src/renderer/src/media/media-viewer.tsx', 'utf8'), /media-viewer-post/)
})

// Review 12-22 20:0x (user «권장대로», iOS 2a804d786): a reel's bottom is the ♥ row's top, and the channel and the words
// stand over its lower part on the foot's shade — iOS ChannelPostViewerLayout.footerShade: nothing 88 above the name row,
// 0.6 black from 28 into it, one smooth curve. The block is as wide as the reel, so the words lie on it.
test('#535 a reel: the channel and the words over its lower part, on iOS\'s shade; the block as wide as the reel', () => {
  assert.match(viewer, /<div className="media-viewer-post-over" ref=\{over\}>[\s\S]*?media-viewer-post-author[\s\S]*?<PostWords [\s\S]*?<\/div>\s*\{surface !== 'public-preview' && <div className="media-viewer-post-actions">/)
  assert.match(viewer, /const reelWidth = tall && stageSize && item\?\.width && item\.height \? Math\.min\(stageSize\[0\], stageSize\[1\] \* item\.width \/ item\.height\) : null/)
  assert.match(viewer, /style=\{reelWidth \? \{ width: reelWidth \} : undefined\}/)
  assert.match(css, /\.media-viewer\[data-tall\] \.media-viewer-post-over \{[^}]*position: absolute;[^}]*bottom: 100%/)
  assert.match(css, /\.media-viewer\[data-tall\] \.media-viewer-post-over::before \{[^}]*top: -88px;[^}]*rgb\(0 0 0 \/ 0\) 0,[^}]*rgb\(0 0 0 \/ \.6\) 116px/)
})

// The harness reel (360×640 in a 880×662 stage) opened at its own size, centred: its foot stood 11 px above the ♥ row and
// it was 12 px narrower than the block. A reel is always fitted to the stage — larger or smaller — and rests on its foot,
// as iOS's scaledToFit does; any other picture keeps tdesktop's opening (own size when smaller, centred).
test('#535 a reel is fitted even when smaller and rests on the stage\'s foot; other pictures open as before', () => {
  const stage = { width: 880, height: 662 }
  assert.deepEqual(opened({ width: 360, height: 640 }, stage, true), { level: zoomToScreenLevel, width: 372, height: 662, x: 254, y: 0 })
  assert.deepEqual(opened({ width: 360, height: 640 }, stage), { level: 0, width: 360, height: 640, x: 260, y: 11 })
  // A window too narrow for the reel's height: as wide as the stage, still on the foot.
  const narrow = { width: 300, height: 662 }
  assert.deepEqual(opened({ width: 1080, height: 1920 }, narrow, true), { level: zoomToScreenLevel, width: 300, height: 533, x: 0, y: 129 })
  assert.deepEqual(resized(opened({ width: 1080, height: 1920 }, stage, true), { width: 1080, height: 1920 }, narrow, true), { level: zoomToScreenLevel, width: 300, height: 533, x: 0, y: 129 })
  const zoom = readFileSync('src/renderer/src/media/zoom-image.tsx', 'utf8')
  assert.match(zoom, /opened\(size, latest\.current\.area, reel\)/)
  assert.match(zoom, /resized\(current, size, area, reel\) : opened\(size, area, reel\)/)
  assert.match(viewer, /<ZoomImage ref=\{zoom\} key=\{selectionId\} reel=\{tall\}/)
  assert.match(css, /\.media-viewer\[data-tall\] \.media-viewer-stage video \{[^}]*height: 100%;[^}]*max-height: none/, 'a reel video fills the stage\'s height too')
})
