import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'

// P2 gaps-26 ★ (review 12-07 14:2x, afternoon queue §Desktop 2 — tdesktop 42f8a36d4, cited only):
// GA-1 the chat list moves by a page with PageUp/PageDown and to its ends with Home/End, as by a row with ↑↓
//      (T/dialogs/dialogs_inner_widget.cpp:6618-6650 selectSkipPage · selectSkip(±rows)).
// GA-2 the active sessions box reads the list again every 60 seconds while it is open (T/settings/sections/
//      settings_active_sessions.cpp:50 kShortPollTimeout · :811-822 shortPollSessions), not while a session is being ended.
// GA-3 the «읽지 않은 메시지» bar is a separator to a screen reader, not a message (T/history/history_inner_widget.cpp:6600-6610).

test('GA-1 ↑↓ a row, PageUp/PageDown a page, Home/End the ends — clamped, nothing for other keys', async () => {
  const keys = await import('../../src/shared/list-keys') as { listKeyTarget?(key: string, index: number, count: number, page: number): number | null }
  assert.equal(typeof keys.listKeyTarget, 'function')
  const at = keys.listKeyTarget!
  assert.deepEqual([at('ArrowDown', 3, 40, 9), at('ArrowUp', 3, 40, 9), at('ArrowUp', 0, 40, 9)], [4, 2, 0])
  assert.deepEqual([at('PageDown', 3, 40, 9), at('PageUp', 3, 40, 9), at('PageDown', 35, 40, 9)], [12, 0, 39])
  assert.deepEqual([at('Home', 17, 40, 9), at('End', 17, 40, 9), at('End', -1, 40, 9)], [0, 39, 39])
  assert.deepEqual([at('ArrowDown', -1, 40, 9), at('Enter', 3, 40, 9), at('End', 0, 0, 9)], [0, null, null])
  const widget = readFileSync('src/renderer/src/dialogs/dialogs-widget.tsx', 'utf8')
  // 2-04 (33): the 2-04 recent-search list shares the keys — the count is the list on screen (recent or rows).
  assert.match(widget, /const count = recentShown \? recent\.length : rows\.length\n\s+const next = listKeyTarget\(event\.key, index, count, Math\.max\(1, Math\.floor\(\(scroll\.current\?\.clientHeight \?\? 0\) \/ rowHeight\)\)\)/)
})

test('GA-2 the sessions box reads again every 60 s while open, skipped while one is being ended', () => {
  const boxes = readFileSync('src/renderer/src/settings/security-boxes.tsx', 'utf8')
  assert.match(boxes, /const sessionsPollMs = 60 \* 1000/)
  assert.match(boxes, /const timer = setInterval\(\(\) => \{ if \(!busyRef\.current\) setReload\(value => value \+ 1\) \}, sessionsPollMs\)/)
  assert.match(boxes, /return \(\) => clearInterval\(timer\)/)
})

test('GA-3 the unread bar is a separator with its words as its name', () => {
  assert.match(readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8'),
    /<div className="history-unread-bar" role="separator" aria-label=\{tr\('새 메시지', \[\], 'divider'\)\}>\{tr\('새 메시지', \[\], 'divider'\)\}<\/div>/)
})
