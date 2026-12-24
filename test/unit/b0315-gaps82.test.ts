import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'

// P2 gaps-82 E1: a channel-tab feed card's comment button opened the channel at the post and no more. iOS opens it with the comments
// open (ChannelFeedView.swift:523-528,549-554 initialFocus .comments). Now a listed channel opens with the post's comments in the
// third column (channel-ui.ts openComments); one not listed opens as its share link does, as before.
test('G82-E1 a feed card\'s comment button opens the post\'s comments', () => {
  const home = readFileSync('src/renderer/src/channels/channel-home.tsx', 'utf8')
  assert.match(home, /const openThread = \(\): void => \{ open\(\); if \(channel\.listed\) openComments\(post\.channelId, post\.id\) \}/)
  assert.match(home, /onClick=\{openThread\} aria-label=\{comments \? tr\('댓글 \{0\}개', \[comments\.toLocaleString\(locale\(\)\)\]\) : tr\('댓글'\)\}>/)
})
