import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as keepBottom from '../../src/renderer/src/history/keep-bottom'
import { EndFollower, followsBottom, keepsBottomOnChange, type ScrollBox } from '../../src/renderer/src/history/keep-bottom'
import { placeOnScreen } from '../../src/shared/left-place'

// Review 19:5x (reports/desktop/2026-11-17-post-bottom-forward.md (1), O2): a history is at its bottom only when nothing is
// left below — tdesktop's `wasScrollTop >= _scroll->scrollTopMax()` (history_widget.cpp:8661-8662 · :8763-8764), which the
// follow (:8712-8713 · :8771-8773), a new message read at the bottom (:4659-4671) and the bar dropped on close (:4622) all
// use. Desktop counted the last 80 px as the bottom. Chromium's scrollTop can be fractional (zoom, HiDPI), so «nothing left»
// is less than one pixel. Only the ↓ button keeps its 480 px (historyToDownShownAfter, chat_helpers.style:1213).
const atEnd = (distance: number): boolean => {
  const at = (keepBottom as { atEnd?: (distance: number) => boolean }).atEnd
  assert.equal(typeof at, 'function', 'keep-bottom.ts holds the one bottom rule (atEnd)')
  return at!(distance)
}
function box(scrollHeight: number, fromBottom: number, clientHeight = 500): ScrollBox & { scrollHeight: number } {
  let top = scrollHeight - clientHeight - fromBottom
  const result = {
    scrollHeight, clientHeight,
    get scrollTop() { return top },
    set scrollTop(value: number) { top = Math.max(0, Math.min(value, result.scrollHeight - result.clientHeight)) }
  }
  return result
}
const below = (b: ScrollBox) => b.scrollHeight - b.clientHeight - b.scrollTop

test('the bottom is less than one pixel from the end: 0 and 0.5 are at it, 1 is not', () => {
  assert.equal(atEnd(0), true)
  assert.equal(atEnd(0.5), true, 'a fractional scrollTop at the end')
  assert.equal(atEnd(1), false)
  assert.equal(followsBottom(0.5, false), true)
  assert.equal(followsBottom(1, false), false)
  assert.equal(followsBottom(0, true), false, 'a window short of the newest is never at its bottom (B184)')
})

test('79 px above the end, a new message keeps the place — in a chat and in an inquiry room', () => {
  assert.equal(followsBottom(79, false), false)
  assert.equal(keepsBottomOnChange(false, followsBottom(79, false), true), false, 'the chat does not take it to the end')
  const follower = new EndFollower(), list = box(2000, 79)
  follower.scrolled(list)
  list.scrollHeight += 100
  follower.changed(list, 0)
  assert.equal(below(list), 179, 'the room keeps its place')
  assert.equal(follower.following, false)
})

test('79 px above the end, the bottom read (B104) is not asked', () => {
  const read = readFileSync('src/renderer/src/history/visible-read.ts', 'utf8')
  assert.match(read, /if \(!atEnd\(element\.scrollHeight - element\.scrollTop - element\.clientHeight\)\) return\n\s+bottomAsked = key; busy = true/)
  assert.equal(atEnd(79), false)
})

test('an inquiry room stopped 79 px above its end has moved (R5); it reads only what is shown (B618)', () => {
  const panel = readFileSync('src/renderer/src/channels/channel-inquiry-panel.tsx', 'utf8')
  assert.match(panel, /const atEnd = \(\): boolean => !newerNow\.current && endReached\(element\.scrollHeight - element\.scrollTop - element\.clientHeight\)/)
  assert.match(panel, /const atBottom = !covered && !newerNow\.current && endReached\(element\.scrollHeight - element\.scrollTop - element\.clientHeight\)/)
  assert.doesNotMatch(panel, /clientHeight <= 80/)
  assert.match(panel, /keptPlace\.current = endReached\(distance\) \? null : place/, 'its place kept while rows are away: none only at the very end')
  assert.doesNotMatch(panel, /distance < 80/)
  assert.equal(atEnd(79), false)
})

test('a chat left 79 px above its end keeps that place to open at again (B184d)', () => {
  // 1000 high, 400 shown, 79 px above the end: the lowest row on screen is m2, its bottom 79 px below the view.
  const rows = [{ messageId: 'm1', start: 0, end: 500 }, { messageId: 'm2', start: 500, end: 1000 }]
  const scrollTop = 1000 - 400 - 79
  assert.deepEqual(placeOnScreen(rows, scrollTop, 400, followsBottom(79, false)), { messageId: 'm2', distance: -79 })
  assert.equal(placeOnScreen(rows, 1000 - 400, 400, followsBottom(0, false)), null, 'at the end: none, it opens at the end')
})
