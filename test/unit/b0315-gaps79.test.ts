import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'

// P2 gaps-79 S5: a row of «조회한 사람» under one's own story did nothing when pressed. tdesktop opens the viewer's short info
// (media_stories_recent_views.cpp:540 PrepareShortInfoBox), iOS their profile (StoryViewerView.swift:1324-1329). Now the row
// opens the person's panel, as the story viewer's own header does (story-viewer.tsx: close, then openPersonInfo).
test('G79-S5 a story viewer row opens the person', () => {
  const viewer = readFileSync('src/renderer/src/stories/own-story-viewer.tsx', 'utf8')
  assert.match(viewer, /<button key=\{row\.uid\} type="button" className="peer-row" onClick=\{\(\) => \{ close\(\); closeViewer\(\); controller\.openPersonInfo\(row\.uid, names\.get\(row\.uid\) \?\? ''\) \}\}>/)
  assert.match(viewer, /<ViewersBox accountUid=\{accountUid\} initial=\{views\} contacts=\{contacts\} close=\{closeBox\} closeViewer=\{close\} \/>/)
})

// P2 gaps-79 S4: a reaction to a story showed as chosen only after the server kept it. tdesktop sets it first
// (data_stories.cpp:1092-1104 setReactionId, then the request), iOS too (StoryViewerView.swift:914-933), and a failure takes it back.
test('G79-S4 a story reaction shows at once and a failure takes it back', () => {
  const viewer = readFileSync('src/renderer/src/stories/story-viewer.tsx', 'utf8')
  assert.match(viewer, /const emoji = myReaction === choice \? null : choice, before = myReaction\n\s+setMyReaction\(emoji\)\n\s+try \{\n\s+const stored = await window\.morse\.setPeerStoryReaction\(accountUid, \{ \.\.\.target\(peer, item\), emoji \}\)\n\s+setMyReaction\(stored\)/)
  assert.match(viewer, /\} catch \(reason\) \{ setMyReaction\(before\); controller\.toast\(errorText\(reason, tr\('반응을 보내지 못했습니다\.'\)\), 'error'\) \}/)
})
