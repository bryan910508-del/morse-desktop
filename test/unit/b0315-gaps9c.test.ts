import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// P2 gaps-9 next three (reports/desktop/2026-12-05-p2-gaps-9.md #7 · #9 · #10, «정함(권장)») @42f8a36d4:
// #7 a story's header — the picture and the name — opens that person (media_stories_header.cpp:342-345 → PrepareShortInfoBox).
// #9 the wheel moves the story bar over the chat list sideways (dialogs_stories_list.cpp:821-851).
// #10 the channel post box has the emoji button, as the chat's (history_widget.cpp:324 _tabbedSelectorToggle; the comment field
//     has it already).
test('G9C-1 the story header opens the person', () => {
  const viewer = readFileSync('src/renderer/src/stories/story-viewer.tsx', 'utf8')
  assert.match(viewer, /<button type="button" className="story-header-person" disabled=\{!uid\} onClick=\{\(\) => \{ if \(uid\) \{ close\(\); controller\.openPersonInfo\(uid, name\) \} \}\}>/)
})

test('G9C-2 the story bar takes the wheel sideways', () => {
  const row = readFileSync('src/renderer/src/stories/stories-row.tsx', 'utf8')
  assert.match(row, /onWheel=\{event => \{ if \(event\.deltaX \|\| !event\.deltaY\) return; event\.currentTarget\.scrollLeft \+= event\.deltaY \}\}/)
})

test('G9C-3 the channel post box has the emoji panel, its emoji at the caret', () => {
  // #609: in the post's own box (channel-post-box.tsx), over the box and with this line's search field.
  const box = readFileSync('src/renderer/src/channels/channel-post-box.tsx', 'utf8')
  assert.match(box, /<EmojiPanel inBox onEmoji=\{insertText\} onClose=\{\(\) => setEmojis\(null\)\} focusField=\{\(\) => field\.current\?\.focus\(\{ preventScroll: true \}\)\} \/>/)
  assert.match(box, /const element = field\.current, words = latest\.current\.text, start = element\?\.selectionStart \?\? words\.length, end = element\?\.selectionEnd \?\? words\.length/)
})
