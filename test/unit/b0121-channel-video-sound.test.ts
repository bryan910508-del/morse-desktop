import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as steps from '../../src/renderer/src/channels/channel-video-steps'

// #140 · #454 (contracts/451-channel-post-menu.md §7, user 12-20): a channel's video pressed open starts with its sound; turned off, it stays off for the next
// video and for one opened again, for as long as the app runs — one state for the app, nothing stored. A video whose sound comes on stops a voice message playing.
test('the sound of a channel\'s videos is one state for the app: on at first, off until it is turned on', () => {
  assert.deepEqual((steps as { channelSound?: { muted: boolean } }).channelSound, { muted: false })
  const viewer = readFileSync('src/renderer/src/channels/channel-media-viewer.tsx', 'utf8')
  assert.match(viewer, /mounted=\{element => \{ played\.current = element; applyStoredLevel\(element\); element\.muted = channelSound\.muted \}\}/); assert.doesNotMatch(viewer, /const muted = useRef/)
  assert.match(viewer, /onVolumeChange=\{event => \{ channelSound\.muted = event\.currentTarget\.muted; keepVideoLevel\(event\.currentTarget\); if \(!event\.currentTarget\.muted && !event\.currentTarget\.paused\) pausePlayback\(\) \}\}/)
  assert.doesNotMatch(readFileSync('src/renderer/src/channels/channel-video-steps.ts', 'utf8'), /localStorage/)
})
