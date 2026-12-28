// Carried from the line after March (tests of 0d8ae64d4).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'

// T5 (gaps-68): a story reply locked the field (a spinner) and held the story until the server answered. tdesktop empties the
// field, takes the focus off it so the story plays on, and says it was sent (media_stories_reply.cpp:323-327 · :492-498
// finishSending → unfocusReply, lng_stories_reply_sent); a failed send gives the words back.
test('D67-T5 a story reply empties the field and the story plays on at once; a failure gives the words back', () => {
  const viewer = readFileSync('src/renderer/src/stories/story-viewer.tsx', 'utf8')
  assert.match(viewer, /function submitReply\(\): void \{\n\s+const text = reply\.trim\(\)\n\s+if \(!peer \|\| !item \|\| !text\) return\n\s+const story = item\.id\n\s+setReply\(''\); replyField\.current\?\.blur\(\)\n\s+void sendStoryReply\(accountUid, peer, item, text\)/)
  assert.match(viewer, /\.catch\(reason => \{ if \(shownStory\.current === story && !written\.current\) setReply\(text\); else keepUnsentReply\(accountUid, story, text\); controller\.toast\(errorText\(reason, tr\('답장을 보내지 못했습니다\.'\)\), 'error'\) \}\)/)
  assert.match(viewer, /const stopped = paused \|\| held \|\| hidden \|\| reacting \|\| typing \|\| Boolean\(reply\) \|\| covered\n/)
  assert.match(viewer, /setReply\(story \? takeUnsentReply\(accountUid, story\) : ''\)\n\s+return \(\) => \{ if \(story && written\.current\) keepUnsentReply\(accountUid, story, written\.current\) \}/, 'gone on meanwhile, the words wait for their own story')
  assert.doesNotMatch(viewer, /setReplying|disabled=\{replying/)
})
