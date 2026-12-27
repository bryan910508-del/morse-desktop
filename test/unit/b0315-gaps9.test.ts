import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// P2 gaps-9 (reports/desktop/2026-12-05-p2-gaps-9.md, «정함(권장)») @42f8a36d4:
// ★1 a channel post's date: a band where the day changes and the full date over the time (history_view_element.cpp:2665-2681 ·
//    :705-725 DateTooltipText).
// ★2 a letter typed in a story goes to its reply field (overlay_widget.cpp:7465-7466 → media_stories_reply.cpp:1026-1027 →
//    history_view_compose_controls.cpp:6133-6137).
// ★3 Esc in the comments cancels the reply first, then closes the panel (history_view_chat_section.cpp:1588-1591 · :4702-4731).
test('G9-1 channel posts: the date band where the day changes, the full date over the time', () => {
  const section = readFileSync('src/renderer/src/channels/channel-section.tsx', 'utf8')
  assert.match(section, /<time dateTime=\{new Date\(time\)\.toISOString\(\)\} title=\{fullTime\(time\)\}>\{messageTime\(time\)\}<\/time>/)
  assert.match(section, /\{shown\.map\(\(post, index\) => <Fragment key=\{post\.id\}>\{postDayBand\(shown\[index - 1\], post\) && <div className="channel-date-band"><span>\{serviceDate\(positionTime\(post\.position\)!\)\}<\/span><\/div>\}/)
  assert.match(section, /const postDayBand = \(before: ChannelPostText \| undefined, post: ChannelPostText\): boolean => \{/)
})

test('G9-2 a letter typed in a story goes to its reply field, where there is one', () => {
  const viewer = readFileSync('src/renderer/src/stories/story-viewer.tsx', 'utf8')
  assert.match(viewer, /if \(contact && typesIntoComposer\(event\.nativeEvent, event\.target as Element\)\) \{ event\.preventDefault\(\); setReply\(value => value \+ event\.key\); replyField\.current\?\.focus\(\); return \}/)
  assert.match(viewer, /<input ref=\{replyField\} className="story-reply-field"/)
})

test('G9-3 Esc with a reply chosen in the comments cancels the reply first', () => {
  const panel = readFileSync('src/renderer/src/channels/channel-comments-panel.tsx', 'utf8')
  assert.match(panel, /useShortcut\(92, command => \{\n\s*if \(command !== 'back' \|\| !reply\) return false\n\s*onReply\(null\); return true\n\s*\}\)/)
})
