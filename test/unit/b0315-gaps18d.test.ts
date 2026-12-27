import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// P2 gaps-18 #2 · #3 (reports/desktop/2026-12-06-p2-gaps-18.md) @42f8a36d4: an empty passcode field says so, and the lock screen's field
// waits while the passcode is checked.
// - The create/change box marks the empty field — the new one, else the one to re-enter — and the re-entry when the two differ
//   (settings_local_passcode.cpp:755-767 newPasscode/reenterPasscode->showError). Morse's «암호 저장» did nothing on an empty field.
// - The lock screen marks an empty field (window_lock_widgets.cpp:294-296 PasscodeAttempt::Empty → showError), takes no typing while the
//   passcode is checked, and gives the field back focused, a wrong one selected (:318-328 setDeriving · :311-316 error → selectAll).
test('G18D-1 the passcode box marks the empty field, or the re-entry that differs', () => {
  const box = readFileSync('src/renderer/src/settings/passcode-boxes.tsx', 'utf8')
  assert.match(box, /if \(!first\) \{ setBad\('first'\); return \}/)
  assert.match(box, /if \(mode !== 'check' && !second\) \{ setBad\('second'\); return \}/)
  assert.match(box, /if \(mode !== 'check' && first !== second\) \{ setBad\('second'\); setError\(tr\('암호가 서로 다릅니다'\)\); return \}/)
  assert.match(box, /invalid=\{bad === 'first' \|\| \(Boolean\(error\) && bad === null\)\}/)
  assert.match(box, /invalid=\{bad === 'second'\} autoFocus=\{bad === 'second'\}/)
})

test('G18D-2 the lock screen marks an empty field and holds it while checking', () => {
  const lock = readFileSync('src/renderer/src/window/lock-screen.tsx', 'utf8')
  assert.match(lock, /if \(!passcode\) \{ setEmpty\(true\); input\.current\?\.focus\(\); return \}/)
  assert.match(lock, /disabled=\{busy\}/)
  assert.match(lock, /aria-invalid=\{Boolean\(error\) \|\| empty\}/)
  assert.match(lock, /useEffect\(\(\) => \{\n\s+if \(busy\) return\n\s+input\.current\?\.focus\(\)\n\s+if \(selectAfter\.current\) \{ selectAfter\.current = false; input\.current\?\.select\(\) \}\n\s+\}, \[busy\]\)/)
  const css = readFileSync('src/renderer/src/styles/auth.css', 'utf8')
  assert.match(css, /\.lock-screen-field input\[aria-invalid="true"\] \{ border-color: var\(--danger\) \}/)
})
