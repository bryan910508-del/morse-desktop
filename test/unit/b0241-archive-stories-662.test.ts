import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { archiveLine, publishArchiveLine, shownArchiveLine } from '../../src/renderer/src/dialogs/archive-placement'

// #662 (review 12-24): with stories hidden and no chat archived, «보관함» was offered and closed itself as it opened, so the stories could
// not be shown again. tdesktop closes an archive that is empty of chats and of stories (window_session_controller.cpp:1652-1662).
test('#662 the archive offered for hidden stories alone stays open, and its key opens it', () => {
  const line = archiveLine([], [], () => ({}) as never, 2)
  assert.deepEqual(line, { count: 0, unread: 0 }); publishArchiveLine('me', line); assert.ok(shownArchiveLine('me')); publishArchiveLine('me', archiveLine([], [], () => ({}) as never, 0)); assert.equal(shownArchiveLine('me'), null)
  const list = readFileSync('src/renderer/src/dialogs/dialogs-widget.tsx', 'utf8'), closing = list.match(/useEffect\(\(\) => \{ if \(archived && status === 'ready'[^\n]*/)?.[0] ?? ''
  assert.match(closing, /!rows\.length && !hiddenStories\)/); assert.match(closing, /rows\.length, hiddenStories\]/)
  assert.match(closing, /controller\.setArchived\(false\)/, 'an inquiry open beside it stays'); assert.doesNotMatch(closing, /showChats/)
  assert.match(readFileSync('src/renderer/src/window/main-window.tsx', 'utf8'), /case 'show-archive':[^\n]*shownArchiveLine\(accountUid\)/)
})
