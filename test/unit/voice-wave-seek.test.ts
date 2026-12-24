import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { waveSeekFraction } from '../../src/renderer/src/history/voice-seek'

// P2 gaps 11-27 second round ⑨ (review 18:3x): the bubble's waveform takes a press while its voice message is the one
// playing or paused, as tdesktop's (history/view/media/history_view_document.cpp:1391-1407 — over the waveform of the
// current, not stopped, voice message the link is seekl; :1471-1487 a drag moves the point; :1952-1972 the release seeks
// there with Media::Player::finishSeeking). A message not started, or stopped, has nothing to seek.

test('where on the waveform: the share of its width, held to 0…1', () => {
  const box = { left: 100, width: 200 }
  assert.equal(waveSeekFraction(100, box), 0)
  assert.equal(waveSeekFraction(200, box), 0.5)
  assert.equal(waveSeekFraction(300, box), 1)
  assert.equal(waveSeekFraction(50, box), 0)
  assert.equal(waveSeekFraction(400, box), 1)
  assert.equal(waveSeekFraction(150, { left: 100, width: 0 }), 0)
})

test('the bubble: a press, a drag and the release seek the current voice message; anything else is left alone', () => {
  const message = readFileSync('src/renderer/src/history/message.tsx', 'utf8')
  // #71: the element is the player's (useVoicePlayback), no longer the bubble's own.
  assert.match(message, /const seekable = Boolean\(playing && isCurrentPlayback\(playing\) && !playing\.ended\)/)
  assert.match(message, /onPointerDown=\{event => \{ if \(!seekable\) return;/)
  assert.match(message, /onPointerUp=\{event => \{ if \(seeking === null\) return;/)
  assert.match(message, /element\.currentTime = at \* element\.duration/)
  const bar = readFileSync('src/renderer/src/history/playback-bar.tsx', 'utf8')
  assert.match(bar, /export function isCurrentPlayback\(element: HTMLMediaElement\): boolean \{ return current\?\.element === element \}/)
  const css = readFileSync('src/renderer/src/styles/history.css', 'utf8')
  assert.match(css, /\.voice-message-wave\.seekable \{[^}]*cursor: pointer/)
})
