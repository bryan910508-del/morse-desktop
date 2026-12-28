// Carried from the line after March (tests of f9e9010f).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'

// P2 gaps-75 S2 · S4 · S5 (two-step): a wrong password left the field without focus (it was disabled while checking) — tdesktop
// gives it focus and selects what was typed (intro_password_check.cpp:153-157; input.cpp:356-358); Enter in an empty hint field
// turned the password on with no hint, which tdesktop's «Continue» refuses (hint.cpp:132-134 — skipping is its own link); after
// turning it off the box went back to its first page, where tdesktop and iOS leave (manage.cpp:219-223 · iOS
// MorseTwoStepSettingsView.swift:272-274).
test('G75-S2 S4 S5 two-step: the field after a wrong password, an empty hint, after turning off', () => {
  const signIn = readFileSync('src/renderer/src/auth/password-step.tsx', 'utf8')
  assert.match(signIn, /useEffect\(\(\) => \{ if \(!step\.busy && step\.error\) \{ field\.current\?\.focus\(\); field\.current\?\.select\(\) \} \}, \[step\.busy, step\.error\]\)/)
  assert.match(signIn, /<input ref=\{field\} type="password"/)
  const box = readFileSync('src/renderer/src/settings/two-step-box.tsx', 'utf8')
  assert.match(box, /setWrong\(count => count \+ 1\)/)
  assert.match(box, /refocus=\{wrong\}/)
  assert.match(box, /onSubmit=\{\(\) => \{ if \(hint\.trim\(\)\) void finish\(step\.purpose, step\.password, hint\) \}\}/)
  assert.match(box, /controller\.toast\(tr\('2단계 인증을 껐어요\.'\)\)\n(?:\s+\/\/.*\n)?\s+close\(\)/)
  const controls = readFileSync('src/renderer/src/ui/controls.tsx', 'utf8')
  assert.match(controls, /useEffect\(\(\) => \{ if \(refocus\) \{ input\.current\?\.focus\(\); input\.current\?\.select\(\) \} \}, \[refocus\]\)/)
})
