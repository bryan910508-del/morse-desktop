import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { keptPlaybackRate, nextPlaybackRate } from '../../src/renderer/src/history/playback-rate'

// P2 gaps 11-27 second round ⑧ (review 18:3x): the voice message speed stays as it was last set, across chats and app
// starts, as tdesktop keeps voicePlaybackSpeed in its settings (core/core_settings.cpp:445 written · :1150-1157 read,
// set from the player bar at media/player/media_player_widget.cpp:501-509) and every voice message plays at it
// (media/player/media_player_instance.cpp:66-75 LookupPlaybackSpeed). Here it is kept on this device (one value for the app).

// Since #81 ⓑ on kept (voice-speed-menu-on-kept.test.ts) the bar's own speeds are the menu's six.
test('a kept speed reads back only as one of the bar\'s own; anything else is 1×', () => {
  assert.equal(keptPlaybackRate('1.5'), 1.5)
  assert.equal(keptPlaybackRate('2'), 2)
  assert.equal(keptPlaybackRate('1'), 1)
  assert.equal(keptPlaybackRate('0.5'), 0.5)
  for (const raw of [null, '', '3', '0.7', 'abc', 'NaN', '1.50001']) assert.equal(keptPlaybackRate(raw), 1, String(raw))
})

test('the bar steps 1× → 1.5× → 2× → 1×', () => {
  assert.equal(nextPlaybackRate(1), 1.5)
  assert.equal(nextPlaybackRate(1.5), 2)
  assert.equal(nextPlaybackRate(2), 1)
})

test('the bar starts from the kept speed and keeps a new one', () => {
  const bar = readFileSync('src/renderer/src/history/playback-bar.tsx', 'utf8')
  assert.match(bar, /let rate = readPlaybackRate\(\)/)
  assert.match(bar, /rate = nextPlaybackRate\(rate\)\n\s+keepPlaybackRate\(rate\)/)
})
