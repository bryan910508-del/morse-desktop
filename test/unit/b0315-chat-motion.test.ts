import assert from 'node:assert/strict'
import { test } from 'node:test'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { colorFilter, lightKeyframes, motionKind, motionStart, onOwnSend } from '../../src/shared/chat-motion'
import { preferencePatch } from '../../src/shared/validation'
import { defaultPreferences } from '../../src/shared/model'

// Chat theme motion (overnight queue 12-06 §Desktop 2 — 3월 다음; contract chat-themes-draft.md §9 · decisions (c) and
// 23:0x «작은 정함 셋»; the numbers are tools/bg-motion-demo.mjs __render's, read and written anew — no code copied):
// a send from this device lights the picture once — «구름» dark: lightning behind the clouds, «구름» light: a glow behind
// them, left then right by the lights that actually lit; «오로라»: only its colour steps — and the sky's colour moves one
// step of three each send, from the first colour when the chat opens. At most one light a second; a light does not start
// before the one before has ended. «끔» · reduced motion · power saving · a hidden window: no light.

test('CM-1 a send from this device: one colour step; a light at most once a second, left and right by the lights that lit', () => {
  let state = motionStart()
  let r = onOwnSend(state, 1000, 'subtle', 'storm', false)
  assert.deepEqual([r.from, r.to, r.light], [0, 1, 'left']); state = r.state
  r = onOwnSend(state, 1300, 'subtle', 'storm', false)
  assert.deepEqual([r.from, r.to, r.light], [1, 2, null], 'too soon: the colour steps, no light'); state = r.state
  r = onOwnSend(state, 2400, 'subtle', 'storm', false)
  assert.deepEqual([r.to, r.light], [0, 'right'], 'the next light is the other side — the skipped send did not count'); state = r.state
  r = onOwnSend(state, 3800, 'subtle', 'storm', false)
  assert.equal(r.light, 'left')
  assert.equal(onOwnSend(motionStart(), 1000, 'off', 'storm', false).light, null)
  assert.equal(onOwnSend(motionStart(), 1000, 'off', 'storm', false).to, 0, '«끔»: no colour step either')
  const reduced = onOwnSend(motionStart(), 1000, 'subtle', 'storm', true)
  assert.deepEqual([reduced.to, reduced.light], [1, null], 'reduced motion: the colour steps at once, no light')
  assert.equal(onOwnSend(motionStart(), 1000, 'subtle', 'aurora-light', false).light, null, 'the aurora changes colour only')
})

test('CM-2 which theme moves how: «구름» dark lightning, light glow; «오로라» colour; the rest and «클래식» none', () => {
  assert.equal(motionKind('cloud', true), 'storm'); assert.equal(motionKind('cloud', false), 'sun')
  assert.equal(motionKind('aurora', false), 'aurora-light'); assert.equal(motionKind('aurora', true), 'aurora-dark')
  for (const id of ['classic', 'dawn', 'dusk', 'aura', 'olive', 'stripes', 'swirl', 'drift'] as const) assert.equal(motionKind(id, true), null, id)
})

test('CM-3 the lights by the contract\'s numbers: «은은하게» soft and slow, «또렷하게» full and quick', () => {
  const peak = (frames: { opacity: number }[]) => Math.max(...frames.map(frame => frame.opacity))
  const left = lightKeyframes('storm', 'left', 'subtle'), right = lightKeyframes('storm', 'right', 'subtle')
  assert.equal(left.duration, 880); assert.equal(right.duration, 1250)
  assert.ok(Math.abs(peak(left.frames) - 0.45 * 0.42) < 1e-9, 'lightning at 0.42 of the strength')
  const vivid = lightKeyframes('storm', 'left', 'vivid')
  assert.equal(vivid.duration, 400); assert.ok(Math.abs(peak(vivid.frames) - 1) < 1e-9)
  const sun = lightKeyframes('sun', 'right', 'subtle')
  assert.equal(sun.duration, 3800); assert.ok(Math.abs(peak(sun.frames) - 0.45) < 0.01)
  assert.equal(left.frames[0]!.opacity, 0); assert.equal(left.frames.at(-1)!.opacity, 0)
})

test('CM-4 the colour steps: three, by kind, over 1.4 s (clouds) or 2.2 s (aurora)', () => {
  assert.equal(colorFilter('storm', 1), 'hue-rotate(30deg) saturate(1.45)')
  assert.equal(colorFilter('sun', 2), 'hue-rotate(12deg) saturate(1.1)')
  assert.equal(colorFilter('aurora-light', 2), 'hue-rotate(-46deg) saturate(1.06)')
  assert.equal(colorFilter('aurora-dark', 1), 'hue-rotate(24deg) saturate(1.08)')
  assert.equal(colorFilter('storm', 0), 'hue-rotate(0deg) saturate(1)')
})

test('CM-5 the setting, the picture layers, the triggers and the pauses', () => {
  assert.equal(defaultPreferences.chatMotion, 'subtle')
  for (const value of ['off', 'subtle', 'vivid']) assert.deepEqual(preferencePatch({ chatMotion: value }), { chatMotion: value })
  assert.throws(() => preferencePatch({ chatMotion: 'loud' }))
  const box = readFileSync('src/renderer/src/settings/settings-box.tsx', 'utf8'), motion = readFileSync('src/renderer/src/history/theme-motion.tsx', 'utf8')
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8'), css = readFileSync('src/renderer/src/styles/chat-themes.css', 'utf8')
  assert.match(box, /motionKind\(preferences\.chatTheme, dark\) && <label className="settings-select"><span>\{tr\('배경 움직임'\)\}<\/span>/)
  for (const [ko, en, ru] of [['배경 움직임', 'Background motion', 'Движение фона'], ['은은하게', 'Subtle', 'Мягко'], ['또렷하게', 'Vivid', 'Ярко']]) {
    assert.equal(JSON.parse(readFileSync('src/shared/i18n/en.json', 'utf8'))[ko!], en); assert.equal(JSON.parse(readFileSync('src/shared/i18n/ru.json', 'utf8'))[ko!], ru)
  }
  // #259 (b259-room-theme): the room's theme, else the app's.
  assert.match(widget, /<ThemeMotion key=\{chatId\} theme=\{shownTheme\} sent=\{ownSends\} on=\{surface\.preset === 'theme'\} \/>/)
  assert.match(widget, /const ownSends = useOwnSends\(chatId, outgoing\.items, pressed\)/)
  // User 12-07 16:3x (b0107-motion-calm): power saving and a hidden window rest; the system's reduced motion is calm.
  assert.match(motion, /const rest = document\.documentElement\.classList\.contains\('reduce-motion'\) \|\| document\.hidden/)
  assert.match(motion, /const calm = !rest && matchMedia\('\(prefers-reduced-motion: reduce\)'\)\.matches/)
  assert.match(css, /\.theme-motion-light \{[^}]*mix-blend-mode: screen/)
  let total = 0
  for (const name of ['storm-left', 'storm-right', 'glow-left', 'glow-right']) {
    const path = `resources/brand/themes/motion/${name}.webp`
    assert.ok(existsSync(path), path); assert.equal(readFileSync(path).subarray(8, 12).toString('latin1'), 'WEBP'); total += statSync(path).size
  }
  assert.ok(total < 1.2 * 1024 * 1024, `${total} bytes (WebP q75, decisions 23:0x ①)`)
})
