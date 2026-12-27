import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { channelVideoStops, stopAfterRemoval, videoStep, WheelSteps } from '../../src/renderer/src/channels/channel-video-steps'

// Review 11-30 21:0x F (#140, contracts/channel-video-feed.md §3 · §3-9, 3월): in the channel media viewer ↑/↓ and one
// wheel notch move to the channel's previous or next video — videos only, a picture passed over, an album's two videos two
// stops, a post whose media cannot be read left out; newest first, down is the next, older one. A video loops (§3-4),
// sound turned off stays off (§3-4), and a deleted post moves on or closes (§3-8). tdesktop sums wheel deltas to a notch
// (media_view_overlay_widget.cpp:7487-7517).
const video = (index: number, available = true) => ({ index, kind: 'video' as const, available, videoAvailable: available, blur: '' })
const image = (index: number) => ({ index, kind: 'image' as const, available: true, videoAvailable: false, blur: '' })
const posts = [
  { id: 'p1', media: [image(0), video(1)] },
  { id: 'p2', media: [video(0, false)] },
  { id: 'p3', media: [video(1), video(0)] },
  { id: 'p4', media: [image(0)] },
  { id: 'p5', media: [video(0)] }
]

test('F-1 the stops are the videos that play, in the feed\'s order', () => {
  assert.deepEqual(channelVideoStops(posts), [{ postId: 'p1', index: 1 }, { postId: 'p3', index: 0 }, { postId: 'p3', index: 1 }, { postId: 'p5', index: 0 }])
})

test('F-2 one step down is the next, older video; up the newer; none past either end', () => {
  assert.deepEqual(videoStep(posts, { postId: 'p1', index: 1 }, 1), { postId: 'p3', index: 0 })
  assert.deepEqual(videoStep(posts, { postId: 'p3', index: 1 }, 1), { postId: 'p5', index: 0 })
  assert.deepEqual(videoStep(posts, { postId: 'p3', index: 0 }, -1), { postId: 'p1', index: 1 })
  assert.equal(videoStep(posts, { postId: 'p1', index: 1 }, -1), null)
  assert.equal(videoStep(posts, { postId: 'p5', index: 0 }, 1), null)
  assert.equal(videoStep(posts, { postId: 'p4', index: 0 }, 1), null, 'a picture is no stop')
})

test('F-3 a deleted post moves to the next video still there, else the one before, else closes', () => {
  const before = channelVideoStops(posts)
  assert.deepEqual(stopAfterRemoval(before, posts.filter(post => post.id !== 'p3'), { postId: 'p3', index: 0 }), { postId: 'p5', index: 0 })
  assert.deepEqual(stopAfterRemoval(before, posts.filter(post => post.id !== 'p5'), { postId: 'p5', index: 0 }), { postId: 'p3', index: 1 })
  assert.equal(stopAfterRemoval(before, [{ id: 'p4', media: [image(0)] }], { postId: 'p1', index: 1 }), null)
})

test('F-4 a notch is one step; a trackpad swipe and its inertia are one step', () => {
  const wheel = new WheelSteps()
  const steps = [30, 30, 30, 30, 40, 40, 40, 20, 10].map((delta, at) => wheel.push(delta, 0, 1000 + at * 16))
  assert.deepEqual(steps.filter(Boolean), [1])
  assert.equal(wheel.push(100, 0, 1000 + 8 * 16 + 250), 1, 'a new notch after the wheel was still')
  assert.equal(new WheelSteps().push(-3, 1, 0), -1, 'three lines up')
  assert.equal(new WheelSteps().push(60, 0, 0), 0, 'less than a notch')
})

test('F-5 the viewer steps on ↑/↓ and the wheel, loops, and keeps the sound off', () => {
  const viewer = readFileSync('src/renderer/src/channels/channel-media-viewer.tsx', 'utf8')
  assert.match(viewer, /stepVideo\(event\.key === 'ArrowDown' \? 1 : -1\)/)
  assert.match(viewer, /const step = wheel\.current\.push\(event\.deltaY, event\.deltaMode, event\.timeStamp\)/)
  assert.match(viewer, /<ViewerVideo [\s\S]{0,400}? loop playsInline/); assert.match(readFileSync('src/renderer/src/media/viewer-video.tsx', 'utf8'), /controls=\{shown\} autoPlay/)
  // #454 (the user 12-20) over gaps-6 #9: the sound off is this run's, how loud is kept (viewer-volume.ts keepVideoLevel).
  assert.match(viewer, /onVolumeChange=\{event => \{ channelSound\.muted = event\.currentTarget\.muted; keepVideoLevel\(event\.currentTarget\);/)
  assert.match(viewer, /applyStoredLevel\(element\); element\.muted = channelSound\.muted/)
  assert.match(viewer, /const to = stopAfterRemoval\(shownStops\.current, listed, \{ postId: post\.id, index \}\)/)
})
