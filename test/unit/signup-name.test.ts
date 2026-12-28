import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { namePromptDue, reservedDisplayName, signupName, signupNameProblem } from '../../src/shared/signup-name'
import { failureFromBody, FirebaseAuthenticationAPI } from '../../src/main/auth/firebase-rest'
import { AuthenticationFailure, type DesktopAuthConfiguration } from '../../src/main/auth/contracts'

// backlog #66 (contract reports/desktop/2026-11-27-signup-name-contract.md, review 11-27 17:4x): a new account is made
// with a name the person typed, as Telegram's sign-up asks for one (tdesktop intro_signup.cpp:160-209 — trimmed, an
// empty first name keeps the step; TA LoginActivity.java:8248-8251; TI AuthorizationSequenceSignUpController.swift:259-267).
// An account whose name is still its ID is asked once, after its chat list is drawn (a Morse-only step, contract §6).

test('the name field: trimmed, 1-50 characters, no control characters, not a reserved name (contract §4)', () => {
  assert.equal(signupNameProblem(''), 'empty')
  assert.equal(signupNameProblem('   \n '), 'empty')
  assert.equal(signupNameProblem('민'), null)
  assert.equal(signupNameProblem('a'.repeat(50)), null)
  assert.equal(signupNameProblem(`  ${'a'.repeat(50)}  `), null, 'measured without the spaces around it')
  assert.equal(signupNameProblem('a'.repeat(51)), 'long')
  assert.equal(signupNameProblem('민\n수'), 'control')
  assert.equal(signupNameProblem('민\t수'), 'control')
  assert.equal(signupNameProblem('🇰🇷 민수 😀'), null, 'emoji and flags are names too')
  assert.equal(signupNameProblem('Иван 王'), null)
  assert.equal(signupNameProblem('morse 공식'), 'reserved')
  assert.equal(signupName('  민수 '), '민수')
  assert.throws(() => signupName(''), /이름을 입력해 주세요/)
  assert.throws(() => signupName('Morse'), /쓸 수 없는 이름이에요/)
  assert.throws(() => signupName(42), /이름을 입력해 주세요/)
})

test('a reserved name is the server\'s list (morse-reserved-names.js @iOS 8dffa83c), look-alikes and hidden characters too', () => {
  for (const name of ['Morse', 'morse', '모스', 'Morse 공식', 'M.o.r.s.e', 'morse_official', 'Morse Team', '모스 고객센터', 'morse·support',
    'MORSE SYSTEM', 'Mоrse', 'm0rse', 'Mor​se', 'ｍｏｒｓｅ', 'morse notices', '모스알림']) assert.equal(reservedDisplayName(name), true, name)
  for (const name of ['Morse Fan', 'morsecode', '모스부호', '민수', 'Morse(Test)', 'abcdefgh']) assert.equal(reservedDisplayName(name), false, name)
})

test('the one-time prompt: the name is still the ID, not an official account, not shown on this device before', () => {
  const base = { userId: 'k7mzq2xa', displayName: 'k7mzq2xa', official: false, shown: false }
  assert.equal(namePromptDue(base), true)
  assert.equal(namePromptDue({ ...base, displayName: ' K7MZQ2XA ' }), true, 'case and spaces aside, the server keeps the ID lower case')
  assert.equal(namePromptDue({ ...base, displayName: '' }), true, 'no name at all shows as the ID')
  assert.equal(namePromptDue({ ...base, displayName: '민수' }), false)
  assert.equal(namePromptDue({ ...base, official: true }), false)
  assert.equal(namePromptDue({ ...base, shown: true }), false)
  assert.equal(namePromptDue({ ...base, userId: '' }), false)
})

test('the server\'s refusal of a reserved name reads as the field\'s own words', () => {
  const failure = failureFromBody({ error: { status: 'INVALID_ARGUMENT', message: 'This name is reserved.', details: { reason: 'reserved-name' } } }, 400, 'creation')
  assert.equal(failure.code, 'reserved-name')
  assert.match(failure.message, /쓸 수 없는 이름이에요/)
})

const appId = '1:123713400904:web:test'
function api(): FirebaseAuthenticationAPI {
  const configuration: DesktopAuthConfiguration = { apiKey: 'key', appId, projectId: 'talky-a38c3', projectNumber: '123713400904',
    platform: process.platform === 'win32' ? 'Windows' : 'macOS', proof: { getProof: async () => ({ token: 'proof', appId, expiresAt: Date.now() + 3600000 }) } }
  return new FirebaseAuthenticationAPI(configuration)
}
function serve(answers: Array<[number, object]>): Array<Record<string, unknown>> {
  const sent: Array<Record<string, unknown>> = []
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    sent.push((JSON.parse(String(init.body)) as { data: Record<string, unknown> }).data)
    const [status, body] = answers.shift()!
    return new Response(JSON.stringify(body), { status })
  }) as typeof fetch
  return sent
}
test('both sign-up callables carry the typed name, and a reserved one comes back as the field\'s words', async () => {
  const input = { userId: 'abcdefgh', displayName: '민수 🇰🇷', backupCode: 'CODE-AAAA-BBBB-CCCC', publicKey: 'key', deviceVendorId: '00000000-0000-4000-8000-000000000000' }
  const made = serve([[200, { result: { uid: 'newUid', token: 'custom' } }]])
  await api().createAccount(input, new AbortController().signal)
  assert.equal(made[0]!.displayName, '민수 🇰🇷'); assert.equal(made[0]!.userId, 'abcdefgh')
  const completed = serve([[200, { result: { ok: true } }]])
  await api().completeProfile(input, 'a.b.c', new AbortController().signal)
  assert.equal(completed[0]!.displayName, '민수 🇰🇷')
  serve([[400, { error: { message: 'This name is reserved.', status: 'INVALID_ARGUMENT', details: { reason: 'reserved-name' } } }]])
  await assert.rejects(api().createAccount({ ...input, displayName: 'Morse' }, new AbortController().signal),
    (error: unknown) => error instanceof AuthenticationFailure && error.code === 'reserved-name')
})

test('the name goes with the sign-up: the ID way and the Apple and Google ways that make an account', () => {
  const rest = readFileSync('src/main/auth/firebase-rest.ts', 'utf8')
  assert.match(rest, /callable\('createAccountWithCustomToken', \{ userId: input\.userId, displayName: input\.displayName,/)
  assert.match(rest, /callable\('completeTalkyProfile', \{ userId: input\.userId, displayName: input\.displayName,/)
  const control = readFileSync('src/main/auth/controller.ts', 'utf8')
  assert.match(control, /async createAccount\(rawUserId: unknown, rawName: unknown\): Promise<AccountCreationResult \| null> \{\n\s+const userId = morseUserId\(rawUserId\), displayName = signupName\(rawName\)/)
  assert.match(control, /api\.createAccount\(\{ userId, displayName, backupCode,/)
  // #868: the name typed, or the account's own when an earlier try had made it already.
  assert.match(control, /let name = displayName\n[\s\S]{0,2600}profile: \{ uid: account\.uid, userId, displayName: name \}/)
  // A name given on «새 계정»; the connect screen's buttons give none, and a new account there keeps its ID (§6 asks).
  assert.match(control, /async signInWithApple\(rawName\?: unknown\): Promise<void> \{ await this\.signInWithProvider\('apple\.com', optionalSignupName\(rawName\)\) \}/)
  assert.match(control, /async signInWithGoogle\(rawName\?: unknown\): Promise<void> \{ await this\.signInWithProvider\('google\.com', optionalSignupName\(rawName\)\) \}/)
  assert.match(control, /const displayName = name \?\? userId/)
  assert.match(control, /api\.completeProfile\(\{ userId, displayName, backupCode,/)
  assert.match(control, /return \{ uid: tokens\.uid, userId, displayName \}/)
  const preload = readFileSync('src/preload/index.ts', 'utf8')
  assert.match(preload, /createAccount: \(userId: string, displayName: string\) => ipcRenderer\.invoke\('morse:auth-create-account', userId, displayName\)/)
  assert.match(preload, /signInWithApple: \(displayName\?: string\) => ipcRenderer\.invoke\('morse:auth-sign-in-apple', displayName\)/)
  const main = readFileSync('src/main/index.ts', 'utf8')
  assert.match(main, /handle\('auth-create-account', \(userId, displayName\) => authentication\.createAccount\(userId, displayName\)\)/)
  assert.match(main, /handle\('auth-sign-in-apple', displayName => authentication\.signInWithApple\(displayName\)\)/)
})

test('«새 계정» asks for the name first, and the three ways to make an account wait for it', () => {
  const intro = readFileSync('src/renderer/src/auth/intro.tsx', 'utf8')
  assert.match(intro, /<input ref=\{nameField\} className="intro-name-input" value=\{name\} maxLength=\{maxProfileNameLength\}/)
  assert.match(intro, /const nameProblem = signupNameProblem\(name\)/)
  // The ways wait for the name by staying on the step when pressed (signup-name-look.test.ts), not by being greyed.
  assert.match(intro, /if \(!userId \|\| busy \|\| needsName\(\)\) return/)
  assert.match(intro, /window\.morse\.authentication\.createAccount\(userId, name\.trim\(\)\)/)
  assert.match(intro, /window\.morse\.authentication\.signInWithApple\(creating\)/)
  const strings = ['다른 사람에게 보이는 이름이에요. 나중에 바꿀 수 있어요.', '이름을 입력해 주세요.', '쓸 수 없는 이름이에요.', '이름을 정해 주세요',
    '지금은 다른 사람에게 아이디 @{0}(으)로 보여요. 이름을 정하면 대화와 알림에 이름이 보여요.', '나중에']
  for (const file of ['src/shared/i18n/en.json', 'src/shared/i18n/ru.json']) {
    const words = JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>
    for (const key of strings) assert.ok(words[key], `${file}: ${key}`)
  }
})

test('the prompt opens once the chat list is ready and no other box is up, and is kept per account on this device', () => {
  const window = readFileSync('src/renderer/src/window/main-window.tsx', 'utf8')
  assert.match(window, /useNamePrompt\(accountUid, listReady\)/)
  const prompt = readFileSync('src/renderer/src/auth/name-prompt.tsx', 'utf8')
  assert.match(prompt, /if \(!ready \|\| layers > 0 \|\| menuOpen \|\| !profile \|\| profile\.uid !== accountUid\) return/)
  assert.match(prompt, /if \(!namePromptDue\(\{ userId: profile\.userId, displayName: profile\.displayName, official, shown: namePromptShown\(accountUid\) \}\)\) return/)
  // Kept the moment it is shown: saved, «나중에», Esc or a click outside alike (contract §6 기록).
  assert.match(prompt, /markNamePromptShown\(accountUid\)\n\s+controller\.showLayer\(close => <NamePromptBox/)
  assert.match(prompt, /window\.morse\.saveProfileName\(accountUid, \{ version: profile\.version, displayName: name\.trim\(\) \}\)/)
  const values = readFileSync('src/renderer/src/app/account-window-values.ts', 'utf8')
  assert.match(values, /forgetNamePrompt\(accountUid\)/)
})
