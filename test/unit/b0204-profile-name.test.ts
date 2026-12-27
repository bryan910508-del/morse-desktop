import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { profileNameEdit, profileNameMessage, profileNameProblem } from '../../src/shared/profile-name'
import { renameProblem, signupName, signupNameProblem } from '../../src/shared/signup-name'

// Review 12-02 16:2x (backlog #66 ③, 11-27 «빈 이름 막기»; three apps, 2-04): the profile's own rename keeps the sign-up's
// rule — the name trimmed, then 1-50 characters, no line breaks, and not empty nor made only of characters nothing shows
// (the Hangul filler, zero-width spaces — the server's normalizedName set). tdesktop's EditNameBox::save refuses an empty
// name with the field's error (boxes/add_contact_box.cpp:1643-1654; the fields' length, :1574-1575). One rule for both:
// a rename sent a name of spaces around 50 characters refused (measured before the trim), and one of a Hangul filler kept.
const filler = 'ㅤ', zeroWidth = '​'

test('N-1 one rule: trimmed, then empty · invisible · over 50 · a line break', () => {
  assert.equal(profileNameProblem(''), 'empty')
  assert.equal(profileNameProblem('   '), 'empty')
  assert.equal(profileNameProblem(filler), 'invisible')
  assert.equal(profileNameProblem(` ${zeroWidth}${zeroWidth} `), 'invisible')
  assert.equal(profileNameProblem(`${filler}김`), null, 'something shows')
  assert.equal(profileNameProblem('a'.repeat(50)), null)
  assert.equal(profileNameProblem(`  ${'a'.repeat(50)}  `), null, 'measured without the spaces around it')
  assert.equal(profileNameProblem('a'.repeat(51)), 'long')
  assert.equal(profileNameProblem('민\n수'), 'control')
  assert.match(profileNameMessage('invisible'), /보이는 글자로 이름을 입력해 주세요/)
  assert.match(profileNameMessage('empty'), /이름을 입력해 주세요/)
})

test('N-2 main\'s check of a rename takes the rule: trimmed, 50 counted after the trim, invisible refused', () => {
  assert.deepEqual(profileNameEdit({ version: '1:0', displayName: '  민수  ' }), { version: '1:0', displayName: '민수' })
  assert.equal(profileNameEdit({ version: '1:0', displayName: `  ${'a'.repeat(50)}  ` }).displayName, 'a'.repeat(50))
  assert.throws(() => profileNameEdit({ version: '1:0', displayName: filler }), /보이는 글자로 이름을 입력해 주세요/)
  assert.throws(() => profileNameEdit({ version: '1:0', displayName: '  ' }), /이름을 입력해 주세요/)
  assert.throws(() => profileNameEdit({ version: '1:0', displayName: 'a'.repeat(51) }), /1~50자/)
})

test('N-3 sign-up is the same rule with the reserved names on top', () => {
  assert.equal(signupNameProblem(filler), 'invisible')
  assert.throws(() => signupName(zeroWidth), /보이는 글자로 이름을 입력해 주세요/)
  assert.equal(signupNameProblem('morse 공식'), 'reserved')
})

test('N-4 the settings rename box says it before it saves, and sends the name trimmed', () => {
  const settings = readFileSync('src/renderer/src/settings/settings-box.tsx', 'utf8')
  assert.match(settings, /problem: name => \{ const problem = renameProblem\(name, \{ name: self\.displayName, official \}\); return problem && problem !== 'empty' \? signupNameMessage\(problem\) : null \}/)
  assert.match(settings, /window\.morse\.saveProfileName\(accountUid, \{ version: self\.version, displayName: displayName\.trim\(\) \}\)/)
  for (const lang of ['en', 'ru']) {
    const words = JSON.parse(readFileSync(`src/shared/i18n/${lang}.json`, 'utf8')) as Record<string, string>
    assert.ok(words['보이는 글자로 이름을 입력해 주세요.'], lang)
  }
})

// #864 (marketing 12-24, screen texts 15): the official account's name went to the server and came back as «reload the latest».
test('N-5 a rename to the official account\'s name is refused by its reason, but for an account the server marked official', () => {
  const now = { name: '민수', official: false }
  for (const name of ['Morse', ' 모스 고객센터 ', 'm0rse.support', 'Моrse']) assert.equal(renameProblem(name, now), 'reserved', name)
  for (const name of ['민수', '모스크바', 'Morse Kim']) assert.equal(renameProblem(name, now), null, name)
  assert.equal(renameProblem('Morse', { ...now, official: true }), null); assert.equal(renameProblem('  Morse ', { name: 'Morse', official: false }), null, 'it stays as it is')
  assert.equal(renameProblem(filler, { ...now, official: true }), 'invisible'); assert.equal(renameProblem('', now), 'empty')
  // main asks once more before anything is sent.
  const main = readFileSync('src/main/index.ts', 'utf8'), at = main.indexOf("handle('save-profile-name'"), handler = main.slice(at, main.indexOf("handle('clear-profile-photo'"))
  assert.match(handler, /renameProblem\(next\.displayName, \{ name: account\.profile\.displayName, official: Boolean\(account\.contacts\.personOfficial\(account\.profile\.uid\)\) \}\)/); assert.ok(handler.indexOf('renameProblem') < handler.indexOf('saveName'))
})
