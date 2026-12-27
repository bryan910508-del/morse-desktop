import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as volume from '../../src/renderer/src/media/viewer-volume'

// P2 gaps-9 next three (reports/desktop/2026-12-05-p2-gaps-9.md #4 · #5 · #6, «정함(권장)») @42f8a36d4:
// #4 a comment pressed twice is replied to (the comments are a ListWidget, DoubleClickQuickAction,
//    history_view_list_widget.cpp:3925-3947).
// #5 a letter typed in the comment list goes to the comment field (history_view_chat_section.cpp:4740-4756).
// #6 a story's sound off is the viewer's one video sound, kept (media_stories_controller.cpp:1139-1149 settings().videoVolume).
test('G9B-1 stories keep the viewer\'s sound off', () => {
  const mod = volume as unknown as Record<string, unknown>
  assert.equal(typeof mod.storedMuted, 'function', 'viewer-volume.ts storedMuted'); assert.equal(typeof mod.keepMuted, 'function', 'viewer-volume.ts keepMuted')
  for (const file of ['src/renderer/src/stories/story-viewer.tsx', 'src/renderer/src/stories/own-story-viewer.tsx', 'src/renderer/src/channels/channel-stories.tsx']) {
    const source = readFileSync(file, 'utf8')
    assert.match(source, /\[muted, setMuted\] = useState\(storedMuted\)/, file)
    assert.match(source, /onClick=\{\(\) => setMuted\(value => keepMuted\(!value\)\)\}/, file)
  }
})

test('G9B-2 the comments: twice to reply, a letter typed goes to the field', () => {
  const panel = readFileSync('src/renderer/src/channels/channel-comments-panel.tsx', 'utf8')
  assert.match(panel, /onDoubleClick=\{event => \{ if \(!onMessageText\(event\.target, event\.clientX, event\.clientY\)\) \{ window\.getSelection\(\)\?\.removeAllRanges\(\); replyTo\(item\) \} \}\}/)
  assert.match(panel, /<div className="channel-comments-list" data-copy-protected=\{copyProtected \|\| undefined\} tabIndex=\{-1\}/)
  assert.match(panel, /onKeyDown=\{event => \{ if \(typesIntoComposer\(event\.nativeEvent, event\.target as Element\)\) event\.currentTarget\.parentElement\?\.querySelector<HTMLTextAreaElement>\('\.comment-compose textarea'\)\?\.focus\(\) \}\}/)
})
