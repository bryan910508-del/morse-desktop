import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { calmStrength, lightKeyframes, motionStart, onOwnSend } from '../../src/shared/chat-motion'

// User 12-07 16:3x «권장대로» (contracts/chat-themes-decisions.md 16:3x 덧, three apps): with the system's reduced motion
// (prefers-reduced-motion) the background still brightens and changes colour — at most «은은하게», no flicker, nothing moves
// place. Power saving (and the app's «메시지 애니메이션 줄이기» under it) and a hidden window rest as before; «끔» is nothing.

test('MC-1 calm caps the strength at «은은하게»', () => {
  assert.deepEqual([calmStrength('vivid'), calmStrength('subtle'), calmStrength('off')], ['subtle', 'subtle', 'off'])
})

test('MC-2 the calm storm fades in and out — no flicker, no brighter than «은은하게»', () => {
  const calm = lightKeyframes('storm', 'left', 'subtle', true), sharp = lightKeyframes('storm', 'left', 'subtle')
  const steps = calm.frames.slice(1).map((frame, index) => Math.abs(frame.opacity - calm.frames[index]!.opacity))
  assert.ok(Math.max(...steps) <= 0.02, `largest step ${Math.max(...steps)}`)
  assert.ok(Math.max(...calm.frames.map(f => f.opacity)) <= Math.max(...sharp.frames.map(f => f.opacity)) + 1e-9)
  assert.ok(calm.duration >= 2000, `${calm.duration}`)
})

test('MC-3 a calm send still lights, spaced by the calm light\'s length', () => {
  const result = onOwnSend(motionStart(), 10_000, 'subtle', 'storm', false, true)
  assert.equal(result.light, 'left')
  assert.equal(result.state.lastLightMs, lightKeyframes('storm', 'left', 'subtle', true).duration)
  assert.equal(onOwnSend(motionStart(), 10_000, 'subtle', 'storm', true, true).light, null, 'resting wins')
})

test('MC-4 the window: rest = power saving / «메시지 애니메이션 줄이기» / hidden; calm = the system\'s reduced motion', () => {
  const motion = readFileSync('src/renderer/src/history/theme-motion.tsx', 'utf8')
  assert.match(motion, /const rest = document\.documentElement\.classList\.contains\('reduce-motion'\) \|\| document\.hidden/)
  assert.match(motion, /const calm = !rest && matchMedia\('\(prefers-reduced-motion: reduce\)'\)\.matches/)
  // The reduced-motion stylesheet (base.css) shortens every transition; the colour step keeps its own length.
  assert.match(motion, /sky\.current\.style\.setProperty\('transition', `filter \$\{colorStepMs\(kind\)\}ms ease-in-out`, 'important'\)/)
})
