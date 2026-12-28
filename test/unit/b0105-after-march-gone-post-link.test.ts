// Carried from the line after March (tests of b6c2a3ad0).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'

// P2 gaps-77 L1/L3: a link to a channel post that is gone opened the channel and said nothing (a listed channel), or a long
// inner sentence (the public preview). tdesktop says «Message doesn't exist.» (history_widget.cpp:8452-8456); iOS a short
// toast (ChannelDetailView.swift:1659-1681). Both now say «게시물을 찾을 수 없습니다.», which Desktop already uses.
test('G77-L1 a link to a gone post says the post cannot be found', () => {
  const section = readFileSync('src/renderer/src/channels/channel-section.tsx', 'utf8')
  assert.match(section, /if \(post\) \{ setMode\(post\.hasMedia \? 'media' : 'text'\); setViewing\(post\.id\) \}\n\s+else controller\.toast\(tr\('게시물을 찾을 수 없습니다\.'\)\)\n[^]*?\n\s+controller\.clearChannelPost\(\)/)
  const preview = readFileSync('src/main/accounts/channel-public-preview.ts', 'utf8')
  assert.match(preview, /if \(linkedPath && rows\.size === 0\) \{[^\n]*value\.postMessage = tr\('게시물을 찾을 수 없습니다\.'\)/)
  assert.doesNotMatch(preview, /지정한 공개 게시물을 현재 조회에서/)
})
