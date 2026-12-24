import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// gaps-16 #12 (review 12-06 07:3x «정함 — Telegram 꼴») @42f8a36d4: a message edited down to emoji alone still says «수정됨» in its
// time line — tdesktop's BottomInfo sets Edited from displayedEditDate for every message (history_view_bottom_info.cpp:694-695), and
// a large emoji draws that same info (history_view_media_unwrapped.cpp:277 _parent->drawInfo); Telegram iOS the same
// (ChatMessageAnimatedStickerItemNode.swift:1112-1123). iOS · Android follow in backlog #217.
test('G16F-1 the edited mark shows on an emoji-only message too', () => {
  const message = readFileSync('src/renderer/src/history/message.tsx', 'utf8')
  assert.match(message, /\{message\.edited && <span>\{tr\('수정됨'\)\}<\/span>\}/)
  assert.doesNotMatch(message, /message\.edited && !emojiOnly/)
})
