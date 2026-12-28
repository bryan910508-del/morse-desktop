import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// P2 gaps-19 ★13 (reports/desktop/2026-12-06-p2-gaps-19.md) @42f8a36d4: from a post's comments one gets back to the post — tdesktop's
// comments root offers «View original» (history_view_message.cpp:2485 · :5937-5945 lng_replies_view_original). Morse's comments panel
// showed the post's words only. The panel gets «게시물로 이동» while the post is a row of the channel's feed beside it (the channel screen
// is opened from three places and is not always there — then nothing is offered), and it brings that row to the middle.
test('G19C-1 the comments panel takes one back to its post in the feed beside it', () => {
  const panel = readFileSync('src/renderer/src/channels/channel-comments-panel.tsx', 'utf8')
  assert.match(panel, /const postRow = \(channelId: string, postId: string\): HTMLElement \| null =>\s*document\.querySelector<HTMLElement>\(`\.channel-cards \.channel-post-row\[data-channel-id="\$\{CSS\.escape\(channelId\)\}"\]\[data-post-id="\$\{CSS\.escape\(postId\)\}"\]`\)/)
  assert.match(panel, /useEffect\(\(\) => \{ setInFeed\(Boolean\(post && postRow\(channelId, postId\)\)\) \}, \[channelId, postId, post, posts\]\)/)
  assert.match(panel, /\{inFeed && <button className="icon-button" aria-label=\{tr\('게시물로 이동'\)\} title=\{tr\('게시물로 이동'\)\}\s*onClick=\{\(\) => \{ postRow\(channelId, postId\)\?\.scrollIntoView\(\{ block: 'center', behavior: 'smooth' \}\); controller\.uncover\(\) \}\}><CornerLeftUp size=\{20\} \/><\/button>\}/)
  const section = readFileSync('src/renderer/src/channels/channel-section.tsx', 'utf8')
  assert.match(section, /<div className="channel-post-row" data-channel-id=\{channelId\} data-post-id=\{post\.id\}>/)
})
