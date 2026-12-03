import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// User 11-10 (via review 17:2x): the local passcode screen's logo was a plain square; it is the sign-in screens' logo,
// the same element and the same rounded corners, with no value of its own.
// The «update needed» screen, on the same .lock-screen page, follows (review 18:2x): no square logo is left.
test('the lock and update-needed screens draw the sign-in logo, rounded as on the sign-in screens', () => {
  const intro = readFileSync('src/renderer/src/auth/intro.tsx', 'utf8')
  const css = readFileSync('src/renderer/src/styles/auth.css', 'utf8')
  for (const file of ['src/renderer/src/window/lock-screen.tsx', 'src/renderer/src/window/update-required.tsx']) {
    const screen = readFileSync(file, 'utf8')
    assert.match(screen, /<img src="\/morse\.png" alt="" className="intro-logo" \/>/, file)
    assert.doesNotMatch(screen, /lock-screen-logo/, file)
  }
  assert.match(intro, /<img className="intro-logo" src="\/morse\.png" alt="" \/>/)
  assert.match(css, /\.intro-logo \{[^}]*border-radius: 22px[^}]*\}/)
  assert.doesNotMatch(css, /\.lock-screen-logo/, 'the square logo rule is gone')
})
