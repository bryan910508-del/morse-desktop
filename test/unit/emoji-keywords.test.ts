import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { emojiKeywordLanguages, emojiQuery, normalizeKeyword, readEmojiKeywords, searchEmojiKeywords, type EmojiKeywordTable } from '../../src/shared/emoji-keywords'
import { buildEmojiKeywordFile } from '../../src/shared/emoji-keywords-build'

// Backlog #90 (c) (review 11-29 14:5x, user «권장대로»; plan reports/desktop/2026-11-29-emoji-keywords-plan.md §5): emoji
// by a word in the field, from the Unicode CLDR annotations carried in the app — one file per language the three apps share
// (resources/emoji-keywords/emoji-keywords-{ko,en,ru}.json), one shared set of test vectors
// (resources/emoji-keywords/emoji-keywords-vectors.json) every app's unit tests run. Telegram's words come from its
// server (tdesktop chat_helpers/emoji_keywords.cpp:386-418); Morse's server has none. The query is tdesktop's
// (emoji_suggestions_widget.cpp:956-967 · :321-336): a «:» not after a letter or digit and not before a space starts it
// and the caret ends it — one letter with no lower case matches that word only (:D), more match words that start with it —
// else the whole field matches a word exactly; the order is the plan's: shorter words first, then the file's order, the
// app's language before English, an emoji once, at most 30.
const vectors = JSON.parse(readFileSync('resources/emoji-keywords/emoji-keywords-vectors.json', 'utf8')) as {
  format: number; maxQueryLength: number; limit: number; tables: Record<string, EmojiKeywordTable>
  cases: { name: string; value: string; caret?: number; langs: string[]; query: { text: string; exact: boolean; from: number; to: number } | null; expect: string[] }[]
}

test('the shared vectors: the query each value asks, and the emoji each finds', () => {
  assert.equal(vectors.format, 1)
  assert.equal(vectors.maxQueryLength, 30)
  assert.ok(vectors.cases.length >= 14)
  for (const item of vectors.cases) {
    const query = emojiQuery(item.value, item.caret ?? item.value.length)
    assert.deepEqual(query, item.query, item.name)
    const found = query ? searchEmojiKeywords(item.langs.map(lang => vectors.tables[lang]!), query.text, query.exact) : []
    assert.deepEqual(found, item.expect, item.name)
  }
})

test('a word is folded the one way every app folds it: NFC, lower case without a locale, spaces trimmed and joined', () => {
  assert.equal(normalizeKeyword('  Red   HEART '), 'red heart')
  assert.equal(normalizeKeyword('하트'), '하트')
  assert.equal(normalizeKeyword('İSTANBUL'), 'i̇stanbul', 'no Turkish rule')
  assert.equal(normalizeKeyword('СЕРДЦЕ'), 'сердце')
})

test('at most 30 emoji; an emoji once', () => {
  const many = Array.from({ length: 40 }, (_, i) => String.fromCodePoint(0x1f600 + i))
  assert.equal(searchEmojiKeywords([[['face', many]]], 'face', true).length, 30)
  assert.deepEqual(searchEmojiKeywords([[['a', ['😀', '😀']], ['ab', ['😀', '😂']]]], 'a', false), ['😀', '😂'])
})

test('a file is used only when it is whole: format 1, its language, built, words in order', () => {
  const good = { format: 1, cldr: '48', lang: 'en', notice: 'Unicode', sha256: '', keywords: [['a', ['😀']], ['b', ['😂']]] }
  assert.deepEqual(readEmojiKeywords(good, 'en'), good.keywords)
  for (const bad of [{ ...good, format: 2 }, { ...good, lang: 'ko' }, { ...good, cldr: '' }, { ...good, keywords: [['b', ['😂']], ['a', ['😀']]] },
    { ...good, keywords: [['a', ['😀']], ['a', ['😂']]] }, { ...good, keywords: [['a', '😀']] }, { ...good, keywords: 'x' }, null, 'x'])
    assert.equal(readEmojiKeywords(bad, 'en'), null, JSON.stringify(bad))
  assert.deepEqual(emojiKeywordLanguages('ko'), ['ko', 'en'])
  assert.deepEqual(emojiKeywordLanguages('en'), ['en'])
})

// A hand-made sample in the annotations' form (not CLDR's own text).
const sample = `<?xml version="1.0" encoding="UTF-8" ?><ldml><annotations>
  <annotation cp="❤">heart | love</annotation>
  <annotation cp="❤" type="tts">red heart</annotation>
  <annotation cp="😀">face | grin | smile &amp; joy</annotation>
  <annotation cp="😀" type="tts">grinning face</annotation>
  <annotation cp="🫨">↑↑↑</annotation>
  <annotation cp="👍🏻">thumbs up</annotation>
  <annotation cp="Ⓐ">letter</annotation>
</annotations></ldml>`

test('the build: words from the keywords and the spoken name, emoji in their full form, none inherited, toned or unknown', () => {
  const file = buildEmojiKeywordFile(sample, 'en', '48', ['❤️', '😀', '👍', '🫨'], 'Copyright © 1991-2025 Unicode, Inc.')
  assert.equal(file.format, 1)
  assert.equal(file.cldr, '48')
  assert.equal(file.lang, 'en')
  assert.match(file.notice, /Unicode CLDR 48 annotations · Copyright © 1991-2025 Unicode, Inc\. · Unicode License v3 \(https:\/\/www\.unicode\.org\/license\.txt\)/)
  assert.deepEqual(file.keywords, [['face', ['😀']], ['grin', ['😀']], ['grinning face', ['😀']], ['heart', ['❤️']], ['love', ['❤️']], ['red heart', ['❤️']], ['smile & joy', ['😀']]])
  assert.equal(file.sha256, createHash('sha256').update(JSON.stringify(file.keywords)).digest('hex'))
  assert.deepEqual(readEmojiKeywords(JSON.parse(JSON.stringify(file)), 'en'), file.keywords)
})

test('the shipped files: one per language, whole, their sha256 their words', () => {
  for (const lang of ['ko', 'en', 'ru', 'ja']) {
    const path = `resources/emoji-keywords/emoji-keywords-${lang}.json`
    assert.ok(existsSync(path), path)
    const file = JSON.parse(readFileSync(path, 'utf8')) as { format: number; lang: string; cldr: string; notice: string; sha256: string; keywords: unknown }
    assert.equal(file.format, 1)
    assert.equal(file.lang, lang)
    assert.match(file.notice, /Unicode/)
    assert.equal(file.sha256, createHash('sha256').update(JSON.stringify(file.keywords)).digest('hex'), path)
    if (file.cldr) assert.notEqual(readEmojiKeywords(file, lang), null, path)
  }
})

test('wired: the build script, the field\'s strip and its keys, the notice', () => {
  const script = readFileSync('scripts/build-emoji-keywords.cjs', 'utf8')
  assert.match(script, /common\/annotations/)
  assert.match(script, /src\/renderer\/src\/history\/emoji-data\.json/)
  const compose = readFileSync('src/renderer/src/history/compose.tsx', 'utf8')
  assert.match(compose, /const emojiSuggest = useEmojiSuggest\(/)
  assert.match(compose, /if \(emojiSuggest\.key\(event\.nativeEvent\)\) \{ event\.preventDefault\(\); return \}/)
  assert.match(compose, /<EmojiSuggestStrip suggest=\{emojiSuggest\} \/>/)
  const strip = readFileSync('src/renderer/src/history/emoji-suggest.tsx', 'utf8')
  for (const path of ['emoji-keywords-ko.json', 'emoji-keywords-en.json', 'emoji-keywords-ru.json', 'emoji-keywords-ja.json']) assert.ok(strip.includes(`resources/emoji-keywords/${path}`), path)
  assert.match(strip, /emojiShowExactDelayMs/)
  assert.match(readFileSync('scripts/third-party-notices.cjs', 'utf8'), /resources\/emoji-keywords\/LICENSE-Unicode\.txt/)
})

test('#661 the mouse does not choose: an emoji it passed over is not what Enter takes', () => {
  const strip = readFileSync('src/renderer/src/history/emoji-suggest.tsx', 'utf8')
  assert.doesNotMatch(strip, /onMouse(Enter|Move|Over)|onPointer(Enter|Move|Over)|hover[(:]/)
  assert.equal(strip.match(/setSelected\(/g)?.length, 5, 'the query and the arrows')
  assert.match(readFileSync('src/renderer/src/styles/history.css', 'utf8'), /\.emoji-suggest-item:hover, \.emoji-suggest-item\.selected/, 'it still lights up')
})
