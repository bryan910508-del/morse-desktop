import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// P2 gaps-17 ★6 (reports/desktop/2026-12-06-p2-gaps-17.md, review 12-06 07:3x ⑤) @42f8a36d4: Esc goes back a step on the sign-in screens
// (Intro::Widget::keyPressEvent, intro_widget.cpp:880-892: Escape → backRequested) — «새 계정» to the code form, the code form opened by
// hand back to the reconnecting screen, an account being added back to the one open, the two-step password's sign-in cancelled.
// A request under way is left to its own «취소».
test('G17C-1 the intro takes «back» by its step; the password step cancels its sign-in', () => {
  const intro = readFileSync('src/renderer/src/auth/intro.tsx', 'utf8')
  assert.match(intro, /useShortcut\(10, command => \{\n\s*if \(command !== 'back'\) return false\n\s*const now = backState\.current\n\s*if \(now\.busy\) return false/)
  assert.match(intro, /if \(now\.mode === 'create'\) \{ setMode\('connect'\); setError\(''\); return true \}/)
  assert.match(intro, /if \(now\.manual\) \{ setManual\(false\); return true \}/)
  assert.match(intro, /if \(now\.adding && now\.hasActive\) \{ void window\.morse\.authentication\.cancelAddAccount\(\)\.catch\(\(\) => \{\}\); return true \}/)
  assert.match(intro, /backState\.current = \{ busy, mode, manual, adding, hasActive \}/)
  const password = readFileSync('src/renderer/src/auth/password-step.tsx', 'utf8')
  assert.match(password, /useShortcut\(11, command => \{ if \(command !== 'back' \|\| step\.busy\) return false; void window\.morse\.authentication\.cancelSignIn\(\)\.catch\(\(\) => \{\}\); return true \}\)/)
})
