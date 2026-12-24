import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { storyRingArcs, storyRingSegmentsMax } from '../../src/shared/story-ring'

// gaps-3 #9 (review 11-28 12:2x): a chat row's picture shows nothing of the person's stories, where tdesktop rings it —
// one segment a story, the read ones thin and the unread in the gradient (dialogs_row.cpp:520-577), drawn by
// PaintOutlineSegments (ui/effects/outline_segments.cpp:12-70: a 10° gap, smaller when many, at most 50 segments,
// outline_segments.h:12) — and a press on the picture of a row with stories opens them (dialogs_widget.cpp:1057-1062).
// The rows read the stories row's one answer (useStoryBar): no read a row.

test('one segment a story, painted from the top as tdesktop does — its unread ones first (last in its list) — a gap between, at most 50', () => {
  assert.equal(storyRingSegmentsMax, 50)
  assert.deepEqual(storyRingArcs(1, 1), [{ from: 0, to: 360, unseen: true }])
  assert.deepEqual(storyRingArcs(1, 0), [{ from: 0, to: 360, unseen: false }])
  const three = storyRingArcs(3, 1)
  assert.equal(three.length, 3)
  assert.deepEqual(three.map(arc => arc.unseen), [true, false, false])
  const gap = three[1]!.from - three[0]!.to
  assert.ok(Math.abs(gap - 10) < 1e-9)
  const total = three.reduce((sum, arc) => sum + (arc.to - arc.from), 0) + 3 * gap
  assert.ok(Math.abs(total - 360) < 1e-9)
  assert.equal(storyRingArcs(80, 80).length, 50)
  // Many stories: the gap shrinks so the segments still show.
  const many = storyRingArcs(40, 0)
  assert.ok(many[0]!.to - many[0]!.from > 0)
  assert.deepEqual(storyRingArcs(0, 0), [])
})

test('the list: rings from the stories row’s answer, a 1:1 only, a press on the picture opens the stories', () => {
  const widget = readFileSync('src/renderer/src/dialogs/dialogs-widget.tsx', 'utf8')
  assert.match(widget, /useRowStories\(accountUid, storyBar\)/)
  assert.match(widget, /<RowStoryPhoto dialog=\{dialog\}>/)
  assert.doesNotMatch(widget, /peerStoryEntry/)
  const ring = readFileSync('src/renderer/src/dialogs/row-story-ring.tsx', 'utf8')
  assert.match(ring, /if \(dialog\.kind !== 'direct' \|\| dialog\.service\) return null/)
  assert.match(ring, /event\.stopPropagation\(\); showStoryViewer\(stories\.accountUid, \[peer\], 0\)/)
})
