import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { inBoth, isKey, isOwnText, setLanguage, sourceText, tr, trIn } from '../../src/shared/i18n'

// #1093 (the user 12-27 14:22 «권장대로해라»; contracts/405-language-packs.md §5 of 12-27): the words in the code are the names every language goes by.
// Korean's softer words are in ko.json alone, so a language pack is not touched by how Korean is said.
const read = (language: string): Record<string, unknown> => JSON.parse(readFileSync(`src/shared/i18n/${language}.json`, 'utf8')) as Record<string, unknown>
const korean = read('ko') as Record<string, string>, english = read('en')

test('#1093 each softer text goes by a name that every language has, and says the same thing with the same values', () => {
  assert.ok(Object.keys(korean).length >= 1343)
  const others = ['en', 'ru', 'ja'].map(language => ({ language, table: read(language) }))
  for (const [name, said] of Object.entries(korean)) {
    for (const { language, table } of others) assert.ok(name in table, `${language}: ${name}`)
    assert.ok(!said.includes('니다') && /[요세까]/.test(said), said); assert.notEqual(said, name)
    assert.deepEqual(said.match(/\{\d+\}/g), name.match(/\{\d+\}/g), said); assert.equal(said.endsWith('.'), name.endsWith('.'), said)
    assert.doesNotMatch(said, /되었어요|하어요|이예요|아니예요|돼어요/, said)
  }
  assert.ok(Object.keys(english).length > 4000)
})
test('#1093 Korean shows the softer words wherever a text passes: said, said in two languages, vouched for, and traced back', () => {
  setLanguage('ko')
  assert.equal(tr('복사했습니다.'), '복사했어요.'); assert.equal(tr('{0}개 대화에 전달했습니다.', [3]), '3개 대화에 전달했어요.'); assert.equal(tr('이 채널의 새 글'), '이 채널의 새 글', 'one not in the table is said as it is')
  assert.equal(trIn('ko', '복사했습니다.'), '복사했어요.'); assert.equal(inBoth('복사했습니다.', 'ko'), '복사했어요.'); assert.equal(inBoth('복사했습니다.', 'en'), `복사했어요.\n\n${String(english['복사했습니다.'])}`)
  // An error main words in Korean, and one a worker words by its name (korean.ts): both are this app's, and the window shows the second softly.
  assert.ok(isOwnText('복사했어요.') && isOwnText('복사했습니다.') && isKey('복사했습니다.')); assert.ok(!isOwnText('TypeError: x'))
  assert.equal(sourceText('복사했어요.'), '복사했습니다.'); assert.equal(sourceText('3개 대화에 전달했어요.'), '{0}개 대화에 전달했습니다.'); assert.equal(sourceText('마이크 권한을 먼저 확인해 주세요.'), '마이크 권한을 먼저 확인해 주세요.')
})
test('#1093 the other languages do not see it', () => {
  setLanguage('en'); assert.equal(tr('복사했습니다.'), english['복사했습니다.']); assert.ok(!isOwnText('복사했어요.')); setLanguage('ko')
})
