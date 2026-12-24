import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as visibleRead from '../../src/renderer/src/history/visible-read'

// B617 (reports/desktop/2026-11-13-b615-crosscheck.md F1, review 10:4x, contract B610 «덧 6»): an unread entry whose read
// around met no network (#5-D) draws the tail after 15 s. A focused window read that tail — visible-read and the bottom
// read both send its newest message — and a read position is a cursor, so every unread message between the first unread
// and the tail, never shown, became read; the late move then opened under a divider over messages already read
// (Phase1 11-13 09:46: badge 92 → 0). tdesktop draws nothing until the page around is there
// (HistoryWidget::firstLoadMessages, history_widget.cpp:4988-5038), so it never reads past what was seen. Now, while that
// tail stands in for the wait (the window's «waiting unread» mark is up and the person has not moved), nothing is read;
// the late move (덧 3) or the person's own move lets the mark go, and reading goes on as before.
type Gate = { historyReady: boolean; connection: string; layers: number; selecting: boolean; secret: boolean; unreadTailHeld: boolean }
const enabled = (visibleRead as unknown as { visibleReadEnabled?: (gate: Gate) => boolean }).visibleReadEnabled
const open: Gate = { historyReady: true, connection: 'ready', layers: 0, selecting: false, secret: false, unreadTailHeld: false }

test('reading is off while the 15 s tail stands in for an unread entry waiting for the network', () => {
  assert.equal(typeof enabled, 'function', 'one rule decides when the open room may read')
  assert.equal(enabled!(open), true)
  assert.equal(enabled!({ ...open, unreadTailHeld: true }), false, 'the tail drawn by the hold is not read')
  for (const closed of [{ historyReady: false }, { connection: 'connecting' }, { layers: 1 }, { selecting: true }, { secret: true }])
    assert.equal(enabled!({ ...open, ...closed }), false, JSON.stringify(closed))
})

test('the window holds reading exactly while its «waiting unread» mark is up, and the room reads by that rule', () => {
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  // Every change of the mark goes through one place that also says whether the tail is held.
  assert.equal((widget.match(/entryWaiting\.current = /g) ?? []).length, 1, 'the mark is set in one place only')
  // Review 23:4x: an entry that failed for good ('failed') holds the same way (chat-entry-failure.test.ts).
  assert.match(widget, /const waitEntry = \(next: [^)]*\): void => \{ entryWaiting\.current = next; setUnreadTailHeld\(next\?\.kind === 'unread' \|\| next\?\.kind === 'failed' \|\| next\?\.kind === 'message'\) \}/)
  // The hold (#5-D 'wait'), the late move under the divider, another focus, the room changing and the person's own
  // move all go through it.
  assert.match(widget, /waitEntry\(\{ accountUid, chatId, kind: 'unread' \}\)/)
  const release = widget.slice(widget.indexOf('const release = (): void => {'), widget.indexOf("const events = ['wheel', 'pointerdown', 'keydown', 'touchstart']"))
  assert.match(release, /waitEntry\(null\)/)
  assert.match(widget, /useVisibleRead\(scroll, \{ accountUid, chatId, history, enabled: visibleReadEnabled\(\{ [^}]*unreadTailHeld[^}]*\}\)/)
})
