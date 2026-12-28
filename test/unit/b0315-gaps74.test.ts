import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { arrangeComments } from '../../src/renderer/src/channels/channel-comment-display'
import type { ChannelCommentItem } from '../../src/shared/channel-comments'

const panel = readFileSync('src/renderer/src/channels/channel-comments-panel.tsx', 'utf8')

// P2 gaps-74 C8: a reply whose comment is gone stood after everything else; iOS keeps it in its own place in time
// (ChannelCommentsView.swift:424-434 topLevelComments).
test('G74-C8 a reply whose comment is gone keeps its place in time', () => {
  const item = (id: string, parent: ChannelCommentItem['parent'], parentId: string | null = null) => ({ id, parent, parentId, authorName: id } as unknown as ChannelCommentItem)
  const rows = arrangeComments([item('a', 'none'), item('lost', 'present', 'gone'), item('b', 'none'), item('a1', 'present', 'a')], 'threads').rows
  assert.deepEqual(rows.map(row => [row.item.id, row.depth]), [['a', 0], ['a1', 1], ['lost', 0], ['b', 0]])
})

// P2 gaps-74 C4: the list never moved — a comment sent stayed out of sight below. tdesktop's finishSending shows the end
// (history_view_chat_section.cpp:3770-3775 showAtEnd); iOS scrolls to the last comment when the count changes
// (ChannelCommentsView.swift:270-273). A list read at its end follows new comments too.
test('G74-C4 after sending, and at the end, the list goes to the newest comment', () => {
  assert.match(panel, /const follow = useRef\(false\), atEnd = useRef\(false\), shown = useRef<number \| null>\(null\)/)
  assert.match(panel, /useLayoutEffect\(\(\) => \{\n\s+const element = list\.current, before = shown\.current\n\s+shown\.current = rows\.length\n\s+if \(!element \|\| before === null \|\| rows\.length <= before \|\| !\(follow\.current \|\| atEnd\.current\)\) return\n\s+follow\.current = false\n\s+element\.scrollTop = element\.scrollHeight/)
  assert.match(panel, /onScroll=\{event => \{ const element = event\.currentTarget; atEnd\.current = element\.scrollHeight - element\.scrollTop - element\.clientHeight < 8; if \(!atEnd\.current\) follow\.current = false \}\}/)
  assert.match(panel, /onSent=\{\(\) => \{ follow\.current = true; const element = list\.current; if \(element\) element\.scrollTop = element\.scrollHeight \}\}/)
  assert.match(panel, /nudgeComments\(accountUid, channelId, postId, count, 1\)\n\s+onSent\(\)/)
})
