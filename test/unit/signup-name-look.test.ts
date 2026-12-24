import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { signupNameNotice } from '../../src/shared/signup-name'

// backlog #66, look (review 11-27 19:4x): «새 계정» and «이름을 정해 주세요» drawn as iOS draws them
// (reports/ios/2026-11-27-signup-name-screens, MorseMessenger IOS 389c7c6b OnboardingView.swift:459-640 ·
// MorseProfileNameViews.swift:5-140). The create buttons take a press while the name is missing and say so under the
// field, as tdesktop's sign-up does (Intro::SignupWidget::submit, intro_signup.cpp:160-187: an empty first name shows
// the field's error and takes the focus back) and iOS's «완료» does (MorseProfileName.notice).

const intro = readFileSync('src/renderer/src/auth/intro.tsx', 'utf8')
const createAt = intro.indexOf("{mode === 'create' && auth.available ? <div className=\"intro-step\">")
const createStep = intro.slice(createAt, intro.indexOf('<RecaptchaNotice />', createAt))
const prompt = readFileSync('src/renderer/src/auth/name-prompt.tsx', 'utf8')
const box = readFileSync('src/renderer/src/boxes/text-edit-box.tsx', 'utf8')

test('the words under the name field: the rule\'s while typing, «이름을 입력해 주세요.» only once a way to make the account was pressed', () => {
  assert.equal(signupNameNotice('', false), null, 'an empty field says nothing before a press')
  assert.equal(signupNameNotice('   ', false), null)
  assert.equal(signupNameNotice('', true), '이름을 입력해 주세요.')
  assert.equal(signupNameNotice(' \n ', true), '이름을 입력해 주세요.')
  assert.equal(signupNameNotice('Morse', false), '쓸 수 없는 이름이에요.', 'a reserved name is said while typing')
  assert.match(signupNameNotice('a'.repeat(51), false) ?? '', /1~50자/)
  assert.equal(signupNameNotice('민수', true), null)
})

test('«새 계정» in iOS order: name · its help · ID · «다른 ID 만들기» · its help · Apple · Google · recovery · the create button last', () => {
  const at = (needle: string): number => {
    const index = createStep.indexOf(needle)
    assert.notEqual(index, -1, needle)
    return index
  }
  const order = [
    'intro-name-input',
    "'다른 사람에게 보이는 이름이에요. 나중에 바꿀 수 있어요.'",
    'intro-id',
    "tr('다른 ID 만들기')",
    "'가입 후엔 변경할 수 없어요. (이름은 언제든 가능)'",
    "appleButton(tr('Apple로 계정 만들기'))",
    "googleButton(tr('Google로 계정 만들기'))",
    "tr('이미 계정이 있어요 · 복구 코드로 연결')",
    "tr('계정 만들기')",
  ].map(at)
  assert.deepEqual(order, [...order].sort((a, b) => a - b))
})

test('the two help lines carry the info mark, and the ID its accent «@», as iOS draws them', () => {
  assert.match(intro, /import \{[^}]*\bInfo\b[^}]*\} from 'lucide-react'/)
  assert.equal(createStep.match(/className="intro-note tip"><Info /g)?.length, 2)
  assert.match(createStep, /<span className="intro-at">@<\/span>/)
})

test('a missing or unusable name does not grey the ways out: a press says why under the field and focuses it', () => {
  assert.doesNotMatch(intro, /waitsForName/)
  assert.match(createStep, /className=\{`button primary block\$\{nameReady \? '' : ' unready'\}`\} type="button" disabled=\{busy \|\| !userId\}/)
  assert.match(intro, /disabled=\{busy\} onClick=\{\(\) => \{ if \(needsName\(\)\) return; void signInWith\('apple', creating\(\)\) \}\}/)
  assert.match(intro, /disabled=\{busy\} onClick=\{\(\) => \{ if \(needsName\(\)\) return; void signInWith\('google', creating\(\)\) \}\}/)
  assert.match(intro, /function needsName\(\): boolean \{[\s\S]{0,200}setNameRequired\(true\)[\s\S]{0,120}nameField\.current\?\.focus\(\)/)
  assert.match(intro, /const nameNotice = signupNameNotice\(name, nameRequired\)/)
  assert.match(createStep, /aria-invalid=\{nameNotice !== null\}/)
})

test('«이름을 정해 주세요»: the explanation above the field, «나중에» then «저장»', () => {
  assert.match(prompt, /lead=\{tr\('지금은 다른 사람에게 아이디 @\{0\}\(으\)로 보여요\./)
  assert.doesNotMatch(prompt, /note=\{tr\('지금은/)
  assert.match(box, /\{lead && <p className="box-text">\{lead\}<\/p>\}\s*<TextField/)
  assert.ok(box.indexOf('{cancel ?? tr(\'취소\')}') < box.indexOf("tr('저장')"), '«나중에» on the left, «저장» on the right')
})

// Review 11-27 20:5x (the person's «권장대로»): the sign-up step is called «새 계정» in all three apps — iOS's sign-up and
// add-account steps take the same words — and Desktop's «새 Morse 계정» goes.
test('the sign-up step is titled «새 계정» (en «New account», ru «Новый аккаунт»)', () => {
  assert.notEqual(createAt, -1)
  assert.match(createStep, /<h1>\{tr\('새 계정'\)\}<\/h1>/)
  assert.doesNotMatch(intro, /tr\('새 Morse 계정'\)/)
  const en = JSON.parse(readFileSync('src/shared/i18n/en.json', 'utf8')) as Record<string, string>
  const ru = JSON.parse(readFileSync('src/shared/i18n/ru.json', 'utf8')) as Record<string, string>
  assert.equal(en['새 계정'], 'New account')
  assert.equal(ru['새 계정'], 'Новый аккаунт')
  assert.equal(en['새 Morse 계정'], undefined, 'the old words leave the tables')
  assert.equal(ru['새 Morse 계정'], undefined)
})
