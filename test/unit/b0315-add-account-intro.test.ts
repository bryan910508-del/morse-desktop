import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// User 12-04 via review 18:3x (정함, Telegram 꼴): adding an account shows the first sign-in screen itself — tdesktop opens
// the same Intro::Widget (intro_widget.cpp:110-121) and, with an account already signed in, starts at its QR step instead
// of the welcome (window_controller.cpp:410-416). Only three things differ: the heading «계정 추가» with a way back, the
// limit notice, and no welcome. The ways to sign in, their order, look and words are the same.
const intro = readFileSync('src/renderer/src/auth/intro.tsx', 'utf8')
const form = intro.slice(intro.indexOf("<form className=\"intro-step\""))

test('IA-1 the sign-in screen says the same thing when an account is added', () => {
  assert.doesNotMatch(intro, /다른 Morse 계정을 이 데스크[탑톱]에 함께 연결합니다/)
  assert.match(form, /<p className="intro-description">\{tr\('기존 Morse 계정을 이 데스크톱에 연결합니다\.'\)\}<\/p>/)
})

test('IA-2 only the heading and the way back depend on adding; every way to sign in is the same', () => {
  const adding = form.split('\n').filter(line => /\badding\b/.test(line))
  assert.deepEqual(adding.length, 1, adding.join('\n'))
  assert.match(adding[0]!, /<h1>\{adding && hasActive \? tr\('계정 추가'\) : tr\('Morse에 연결하기'\)\}<\/h1>/)
  for (const part of ['<QrSignInPanel auth={auth} />', "tr('계정 연결')", "appleButton(tr('Apple로 로그인'))", "googleButton(tr('Google로 로그인'))", "tr('새 계정 만들기')"])
    assert.ok(form.includes(part), part)
  assert.match(intro, /const back = adding && hasActive && !busy && <button className="intro-back"/)
})
