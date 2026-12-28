import assert from 'node:assert/strict'
import { test } from 'node:test'
import { resolveLanguage, setLanguage, sourceText, tr } from '../../src/shared/i18n'
import en from '../../src/shared/i18n/en.json'
import ru from '../../src/shared/i18n/ru.json'

// iOS LocalizationService: the saved language, else the system's when Morse has it, else Korean.
test('the language is the saved choice, then the first system language Morse has, then English', () => {
  assert.equal(resolveLanguage('ru', ['en-US']), 'ru')
  assert.equal(resolveLanguage(null, ['en-GB', 'ko-KR']), 'en')
  // Backlog 394 (0.241.60): a system language Morse does not have opened in Korean — a French or German person's first
  // screen. English then, as Telegram's own words and iOS (the bundle's development region), which takes the first of the
  // system's languages it has before that.
  // #105: Japanese is a language here (b0315-ja JA-3).
  assert.equal(resolveLanguage(undefined, ['ja-JP']), 'ja')
  assert.equal(resolveLanguage(undefined, ['zh-CN']), 'en')
  assert.equal(resolveLanguage(null, ['fr-FR', 'de-DE']), 'en')
  assert.equal(resolveLanguage('fr', []), 'en')
  assert.equal(resolveLanguage(null, ['fr-FR', 'ru-RU', 'ko-KR']), 'ru')
  assert.equal(resolveLanguage(null, ['ko-KR', 'en-US']), 'ko')
  assert.equal(resolveLanguage('ko', ['fr-FR']), 'ko')
})

test('words are looked up by their Korean text, with numbered values and plural forms', () => {
  setLanguage('ko')
  assert.equal(tr('댓글 {0}개', [3]), '댓글 3개')
  setLanguage('en')
  assert.equal(tr('댓글 {0}개', [1]), '1 comment')
  assert.equal(tr('댓글 {0}개', ['1,204']), '1,204 comments')
  assert.equal(tr('없는 문장 {0}', ['x']), '없는 문장 x', 'a missing translation falls back to Korean')
  setLanguage('ru')
  assert.equal(tr('댓글 {0}개', [2]), '2 комментария')
  assert.equal(tr('댓글 {0}개', [5]), '5 комментариев')
  assert.equal(tr('댓글 {0}개', [21]), '21 комментарий')
  setLanguage('ko')
})

test('a translated message can be traced back to its Korean text', () => {
  setLanguage('en')
  assert.equal(sourceText(tr('마이크 권한을 먼저 확인해 주세요.')), '마이크 권한을 먼저 확인해 주세요.')
  assert.equal(sourceText(tr('만료 {0}', ['today'])), '만료 {0}')
  assert.equal(sourceText('not ours'), 'not ours')
  setLanguage('ko')
})

test('every translation keeps the values of its Korean text', () => {
  const holders = (text: string): string => [...new Set(text.match(/\{\d+\}/g) ?? [])].sort().join(',')
  for (const table of [en, ru] as Record<string, string | Record<string, string>>[]) {
    for (const [key, entry] of Object.entries(table)) {
      for (const text of typeof entry === 'string' ? [entry] : Object.values(entry)) {
        for (const holder of text.match(/\{\d+\}/g) ?? []) assert.ok(key.includes(holder), `${key} → ${text}`)
        if (typeof entry === 'string') assert.equal(holders(text), holders(key), key)
        assert.doesNotMatch(text, /[가-힣]/, key)
      }
    }
  }
})

// The review, 12-27: «1 unread messages», «Удалить 2 сообщений». A count with a noun in the plural beside it names its forms; a limit («up to {0}», «не более {0}») is one
// number that never ends in 1, and takes the one form it has.
const oneForm = (table: Record<string, unknown>, noun: RegExp, limit: RegExp, counted: (key: string, holder: string) => boolean): string[] => Object.entries(table).flatMap(([key, entry]) =>
  typeof entry !== 'string' ? [] : [...entry.matchAll(noun)].filter(found => counted(key, found[1]!) && !limit.test(entry.slice(0, found.index))).map(() => `${key} → ${entry}`))
const englishNoun = /(\{\d\})(?: (?!(?:from|in|of|on|to|at|and|is|was|will|set|now|for|with|joined|left|turned|needs|permanently)\b)[a-z]+)? (?!(?:is|was|has|needs)\b)(?:[a-z]+s|people)\b/g
const russianNoun = /(\{\d\})[ \u00a0](?:[а-яё]+(?:ых|их|ие|ые|ое|ая) )?(?!фото(?![а-яё]))[а-яё]{3,}(?![а-яё.(])/g
const counter = (key: string, holder: string): boolean => /^(?:개|명|장|건|대|자|초|분|시간|일|주|년|번|회|곳)/.test(key.slice(key.indexOf(holder) + holder.length))
test('a count with a noun beside it has the forms of its language, in English and Russian', () => {
  assert.deepEqual(oneForm(en, englishNoun, /(?:up to|at least|within|1–) ?$/i, () => true), [])
  assert.deepEqual(oneForm(ru, russianNoun, /(?:до|не более|не больше|не менее|Уложитесь в|в течение) $/i, counter), [])
  const short = (table: Record<string, unknown>, forms: string[]): string[] => Object.entries(table).filter(([, entry]) => typeof entry !== 'string' && forms.some(form => !(entry as Record<string, string>)[form])).map(([key]) => key)
  assert.deepEqual([short(en, ['one', 'other']), short(ru, ['one', 'few', 'many', 'other'])], [[], []])
  assert.equal(oneForm({ 'x {0}개': '{0} unread messages' }, englishNoun, /up to $/, () => true).length, 1, 'it finds one')
  assert.equal(oneForm({ '{0}개 x': 'Удалить {0} сообщений' }, russianNoun, /до $/, counter).length, 1, 'and in Russian')
})
test('one unread message is a message, and two are deleted as two', () => {
  setLanguage('en'); assert.deepEqual([tr('읽지 않은 메시지 {0}개', [1]), tr('읽지 않은 메시지 {0}개', [3]), tr('조회 {0}', ['1']), tr('조회 {0}', ['1,204']), tr('{0}주', [1])], ['1 unread message', '3 unread messages', '1 view', '1,204 views', '1 week'])
  setLanguage('ru'); assert.deepEqual([2, 5, 21].map(count => tr('{0}개 메시지 삭제', [count])), ['Удалить 2 сообщения', 'Удалить 5 сообщений', 'Удалить 21 сообщение'])
  setLanguage('ko')
})
