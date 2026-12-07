import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// Review 17:4x ④, three small ones read before and recorded only.
type Reading = { setReadingIdle(value: boolean): void; onReadingResumed(listener: () => void): () => void; readingResumed?: () => void }

// Self-review 6 F6 (reports/desktop/2026-11-14-self-review-6.md): the chat's bottom read (B104 markBottomRead) refused while a
// menu was over the window was not asked again with the same newest message and revision — main's gate closes under a
// menu (canReadWindow menuOpen) and the window never heard it open again. tdesktop: the window active again checks what it
// shows (window_controller.cpp:189-194 checkActivation). Main now says when a menu closes, as it says the person is back.
test('④ F6: a menu closing tells the window, and what reads (a bottom read asked under the menu) looks again', async () => {
  const reading = await import('../../src/renderer/src/app/reading-window') as unknown as Reading
  assert.equal(typeof reading.readingResumed, 'function', 'the window hears a menu close')
  let looked = 0
  const stop = reading.onReadingResumed(() => { looked += 1 })
  reading.readingResumed!()
  assert.equal(looked, 1)
  reading.setReadingIdle(true); looked = 0
  reading.readingResumed!()
  assert.equal(looked, 0, 'still away: nothing reads yet')
  reading.setReadingIdle(false); assert.equal(looked, 1, 'back from away')
  stop()
  const main = readFileSync('src/main/index.ts', 'utf8')
  assert.match(main, /new NativeContextMenus\(\(\) => \{ accounts\.active\?\.readingActivityChanged\(\); if \(!contextMenus\.open\) emit\(\{ type: 'reading-resumed' \}\) \}\)/)
  assert.match(readFileSync('src/renderer/src/main.tsx', 'utf8'), /else if \(event\.type === 'reading-resumed'\) readingResumed\(\)/)
  assert.match(readFileSync('src/renderer/src/history/visible-read.ts', 'utf8'), /onReadingResumed\(\(\) => \{ bottomAsked = ''; changed\(\) \}\)/, 'the bottom read is asked once more')
})

// Scroll-follow O1 (reports/desktop/2026-11-13-scroll-follow-crosscheck.md): «최근 메시지로 이동» whose latestHistory threw
// left pendingScroll 'bottom' and bottom true; the next change of the rows (an older page, a reaction) took the room to the
// end of the window it had instead of keeping the place it was read at.
// Self-review 12 F-c: an earlier jump that fails while a later one is on its way leaves what the later one asked for.
test('④ O1: a failed jump to the newest leaves no «bottom» asked; the room stays where it is read', () => {
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  const jump = widget.slice(widget.indexOf('  async function jumpLatest('), widget.indexOf('  // HistoryInner\'s scroll date'))
  assert.match(jump, /const jump = \+\+latestJump\.current\n/)
  assert.match(jump, /catch \(reason\) \{\n\s*if \(jump !== latestJump\.current\) \{ controller\.toast\(errorText\(reason, tr\('최근 메시지를 불러오지 못했습니다\.'\)\), 'error'\); return \}\n\s*if \(pendingScroll\.current === 'bottom'\) pendingScroll\.current = null\n\s*const element = scroll\.current\n\s*if \(element\) bottom\.current = followsBottom\(element\.scrollHeight - element\.scrollTop - element\.clientHeight, current\.current\.newerAvailable\)/)
})

// Self-review 9 P3 (reports/desktop/2026-11-15-self-review-9.md): an inquiry room read down to its newest (newer()) reached
// its end with no scroll — EndFollower kept atBottom false until the next scroll, so a message that came then stood under a
// bar and the room did not follow it, though it was read at its end.
test('④ P3: the inquiry room\'s end reached by reading down is looked at where it is read, after the follower', () => {
  const panel = readFileSync('src/renderer/src/channels/channel-inquiry-panel.tsx', 'utf8')
  const follower = panel.indexOf('follower.changed(element, waiting.length) }, [newest, waiting.length])')
  const reached = panel.search(/const reachedEnd = !thread\?\.newerAvailable\n\s*useLayoutEffect\(\(\) => \{ const element = list\.current; if \(element && reachedEnd && rowsShownNow\.current\) setAway\(follower\.scrolled\(element\) > 480\) \}, \[reachedEnd\]\)/)
  assert.ok(reached > follower && follower > 0, 'once the end is laid out')
})
