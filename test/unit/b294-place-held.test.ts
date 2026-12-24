import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// #294 ① (0.241.60, Phase1 12-19): a kept page now comes before the list has drawn a row. The room was taken as settled two
// frames later, its place counted from estimated heights — and where that scroll touched the end, the list took it for the
// person reading at the bottom and let the place go: the first two rooms of a run opened elsewhere (0.241.59, whose page came
// 0.4 s later, had 14 of 14 right). tdesktop counts the scroll from laid out items (history_widget.cpp countInitialScrollTop).
async function load() { return import('../../src/renderer/src/history/settle') as Promise<Record<string, (...args: never[]) => unknown>> }

test('a room is settled after two frames, but not while the row it opens at is elsewhere — eight frames at most', async () => {
  const { settleDone } = await load() as unknown as { settleDone(frames: number, inPlace: boolean): boolean }
  assert.equal(settleDone(1, true), false); assert.equal(settleDone(2, true), true)
  assert.equal(settleDone(2, false), false); assert.equal(settleDone(7, false), false); assert.equal(settleDone(8, false), true, 'never hidden for long')
})

test('the row stands where it should: its end at the kept distance, or its start at the top, or the list can go no further', async () => {
  const { rowInPlace } = await load() as unknown as { rowInPlace(row: { top: number; bottom: number } | null, view: { top: number; bottom: number }, distance: number | null, atEnd: boolean): boolean }
  const view = { top: 100, bottom: 800 }
  assert.equal(rowInPlace(null, view, -16, false), false, 'not drawn yet')
  assert.equal(rowInPlace({ top: 700, bottom: 816 }, view, -16, false), true); assert.equal(rowInPlace({ top: 700, bottom: 815.4 }, view, -16, false), true)
  assert.equal(rowInPlace({ top: 649, bottom: 765 }, view, -16, false), false)
  assert.equal(rowInPlace({ top: 649, bottom: 765 }, view, -16, true), false, 'an estimate that touched the end is not the place')
  assert.equal(rowInPlace({ top: 100, bottom: 140 }, view, null, false), true); assert.equal(rowInPlace({ top: 300, bottom: 340 }, view, null, false), false)
  assert.equal(rowInPlace({ top: 300, bottom: 340 }, view, null, true), true, 'the first unread near the end cannot reach the top')
})

test('the window waits for the place, and its own scrolling to it is not the person going to the bottom', () => {
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(widget, /if \(settleDone\(\+\+frames, heldInPlace\(\)\)\) setSettled\(true\); else handle = requestAnimationFrame\(step\)/)
  assert.match(widget, /const distance = element\.scrollHeight - element\.scrollTop - element\.clientHeight\n\s*\/\/[^\n]+\n\s*if \(!holdPlace\.current\) \{\n\s*bottom\.current = followsBottom\(/)
})

test('a room left right after the page above joined hands over the place its rows stand at, not the one of its last scroll', () => {
  // Phase1 12-19: the rows that joined were measured after the scroll that brought them, so the place counted at that scroll was
  // 51 px off when the room was left then (every launch's second room). tdesktop's scroll state is of laid out items.
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(widget, /const placeDrawn = \(\): LeftPlace \| null => \{/)
  assert.match(widget, /useLayoutEffect\(\(\) => \(\) => \{ if \(!holdPlace\.current && !bottom\.current\) placeNow\.current = placeDrawn\(\) \?\? placeNow\.current \}, \[accountUid, chatId\]\)/)
})
