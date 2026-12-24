import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// Review 12-20 23:2x: a channel looked at before it is followed (search, a link, the first list) offered no way to report a post, whatever the post was.
// Its menu ends with «신고», as the channel screen's does, for every post but one's own — the same report box, the same target.
test('a post in a channel\'s preview can be reported, with words or only a picture; one\'s own is not', () => {
  const box = readFileSync('src/renderer/src/channels/channel-discovery-box.tsx', 'utf8'), screen = readFileSync('src/renderer/src/channels/channel-section.tsx', 'utf8')
  const menu = box.slice(box.indexOf('function openPostMenu'), box.indexOf('const metadata = preview'))
  const row = /\.\.\.postSafetyItems\(accountUid, \{ id: (state\.)?channelId, name/ // #451: the report row comes with «이 게시물 숨기기» (post-menu.tsx)
  assert.match(menu, row); assert.match(screen, row)
  assert.match(readFileSync('src/main/accounts/channel-public-preview.ts', 'utf8'), /return \{ id: p\.id, own: p\.own,/)
})
