import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { insertAtCaret } from '../../src/shared/insert-text'

// Backlog #81 ⓔ (review 11-28 10:4x 1): a channel comment's field has no emoji button, where tdesktop's comment thread is
// a ChatWidget (history_view_chat_section.cpp:414-421) built on the same ComposeControls, which always makes the emoji
// toggle (_tabbedSelectorToggle, history_view_compose_controls.cpp:1259-1261). TA the same (ChatActivityEnterView.java:2704).
// A Morse comment is words only (the server keeps its text), so the panel here is the emoji half of the chat's panel.

test('an emoji goes in at the caret, over a selection, and not past the field’s limit', () => {
  assert.deepEqual(insertAtCaret('ab', 1, 1, '😀', 1000), { text: 'a😀b', caret: 1 + '😀'.length })
  assert.deepEqual(insertAtCaret('abcd', 1, 3, '👍', 1000), { text: 'a👍d', caret: 1 + '👍'.length })
  assert.deepEqual(insertAtCaret('', 0, 0, '🔥', 1000), { text: '🔥', caret: '🔥'.length })
  assert.equal(insertAtCaret('x'.repeat(999), 999, 999, '😀', 1000), null)
  assert.deepEqual(insertAtCaret('x'.repeat(998), 998, 998, '😀', 1000)?.text.length, 1000)
  // A caret past the end (a field not drawn yet) lands at the end.
  assert.deepEqual(insertAtCaret('ab', 9, 9, '😀', 1000), { text: 'ab😀', caret: 2 + '😀'.length })
})

test('the comment field: an emoji button opening the emoji panel, its choice written into the stored draft', () => {
  const comments = readFileSync('src/renderer/src/channels/channel-comments-panel.tsx', 'utf8')
  assert.match(comments, /<button type="button" className=\{`icon-button compose-entities\$\{emojis \? ' active' : ''\}`\} data-entity-toggle aria-label=\{tr\('이모지'\)\} aria-expanded=\{emojis\}/)
  assert.match(comments, /\{emojis && <EmojiPanel onEmoji=\{insertEmoji\} onClose=\{\(\) => setEmojis\(false\)\} focusField=\{\(\) => field\.current\?\.focus\(\)\} \/>\}/)
  assert.match(comments, /const placed = insertAtCaret\(latest\.current, element\?\.selectionStart \?\? latest\.current\.length, element\?\.selectionEnd \?\? latest\.current\.length, emoji, maxCommentText\)/)
  assert.match(comments, /change\(placed\.text\)/)
  assert.match(comments, /maxLength=\{maxCommentText\}/)
  const panel = readFileSync('src/renderer/src/history/entity-panel.tsx', 'utf8')
  assert.match(panel, /export function EmojiPanel\(\{ onEmoji, onClose, focusField, inBox = false \}: \{ onEmoji\(emoji: string\): void; onClose\(\): void; focusField\(\): void; inBox\?: boolean \}\)/)
  // The chat's panel keeps its emoji half and its stickers.
  // Merged with #70 (25eb271): the chat's panel keeps its skin-tone grid in place; the comment field's EmojiPanel draws EmojiGrid.
  assert.match(panel, /<EmojiGrid pick=\{pick\} recent=\{recent\} search=\{search\} \/>/)
  assert.match(readFileSync('src/renderer/src/styles/channels.css', 'utf8'), /\.comment-compose \.entity-panel \{ left: 8px; right: 8px; width: auto; max-width: 360px \}/)
})
