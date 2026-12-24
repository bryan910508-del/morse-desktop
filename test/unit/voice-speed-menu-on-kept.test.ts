import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as rates from '../../src/renderer/src/history/playback-rate'

// Backlog #81 ⓑ rebuilt on the kept speed (review 11-28 19:2x ①): the bar's speed is kept as one value (d37aee1,
// playback-rate.ts — tdesktop's voicePlaybackSpeed, core_settings.cpp:445 · :1150-1157), and it now takes the six speeds
// of tdesktop's menu (FillSpeedMenu, media/player/media_player_dropdown.cpp:216-246: 0.5 · 1 · 1.2 · 1.5 · 1.7 · 2) shown
// over the button (WithDropdownController). A click still steps 1× → 1.5× → 2× → 1× from the step at or just above the
// speed, as Telegram-Android's bar (FragmentContextView.java toggleSpeeds :870 · :890-905) and the phones' «on kept» builds
// (iOS bb7f5c1a · Android 7cdcbebe ChatPlaybackRates). What was kept before (1 · 1.5 · 2) reads as it was.

test('the six speeds with tdesktop’s names; the label has no trailing zero', () => {
  assert.deepEqual([...rates.playbackRates], [0.5, 1, 1.2, 1.5, 1.7, 2])
  assert.deepEqual(rates.playbackRateNames.map(name => name.rate), [0.5, 1, 1.2, 1.5, 1.7, 2])
  assert.deepEqual(rates.playbackRateNames.map(name => name.label), ['느리게', '보통', '조금 빠르게', '빠르게', '더 빠르게', '아주 빠르게'])
  assert.deepEqual(rates.playbackRates.map(rate => rates.playbackRateText(rate)), ['0.5×', '1×', '1.2×', '1.5×', '1.7×', '2×'])
})

test('a kept speed reads back as any of the six, the old steps as they were; anything else is 1×', () => {
  for (const [raw, rate] of [['0.5', 0.5], ['1.2', 1.2], ['1.7', 1.7], ['1.5', 1.5], ['2', 2], ['1', 1]] as const) assert.equal(rates.keptPlaybackRate(raw), rate, raw)
  for (const raw of [null, '', '3', '0.7', 'abc', 'NaN', '1.50001']) assert.equal(rates.keptPlaybackRate(raw), 1, String(raw))
})

test('a click steps from the step at or just above the speed', () => {
  assert.deepEqual([1, 1.5, 2, 0.5, 1.2, 1.7].map(rate => rates.nextPlaybackRate(rate)), [1.5, 2, 1, 1.5, 2, 1])
})

test('the bar: the click steps and keeps; the menu (pointer resting, right click, menu key) picks one of the six and keeps it', () => {
  const bar = readFileSync('src/renderer/src/history/playback-bar.tsx', 'utf8')
  assert.match(bar, /rate = nextPlaybackRate\(rate\)\n\s+keepPlaybackRate\(rate\)/)
  assert.match(bar, /onMouseEnter=\{event => \{ const target = event\.currentTarget; hover = setTimeout\(\(\) => openSpeedMenu\(target\), speedMenuDelay\) \}\}/)
  assert.match(bar, /onContextMenu=\{event => \{ event\.preventDefault\(\); openSpeedMenu\(event\.currentTarget\) \}\}/)
  assert.match(bar, /onSelect: \(\) => setRate\(point\.rate\)/)
  assert.match(bar, /\{playbackRateText\(rate\)\}<\/button>/)
  const en = JSON.parse(readFileSync('src/shared/i18n/en.json', 'utf8')) as Record<string, string>
  const ru = JSON.parse(readFileSync('src/shared/i18n/ru.json', 'utf8')) as Record<string, string>
  for (const text of ['느리게', '보통', '조금 빠르게', '빠르게', '더 빠르게', '아주 빠르게']) { assert.ok(en[text], text); assert.ok(ru[text], text) }
})
