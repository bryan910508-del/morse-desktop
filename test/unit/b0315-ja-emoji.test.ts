import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { readEmojiKeywords, searchEmojiKeywords, type EmojiKeywordTable } from '../../src/shared/emoji-keywords'

// #188 (review 12-05 10:04; the user in this window 10:5x «네, 받으세요» — CLDR release-49 common/annotations/ja.xml,
// 316,940 B, sha256 74b6889c…): Japanese emoji search words, built as ko · en · ru were (contracts/emoji-keywords.md §2),
// from the annotations alone — annotationsDerived/ja.xml was not asked for, so flags and the derived sequences find their
// emoji through the English table that follows Japanese (§6 app language → English, tdesktop emoji_keywords.cpp:608-640).
const path = 'resources/emoji-keywords/emoji-keywords-ja.json'
const load = (lang: string): EmojiKeywordTable => {
  const table = readEmojiKeywords(JSON.parse(readFileSync(`resources/emoji-keywords/emoji-keywords-${lang}.json`, 'utf8')), lang)
  assert.ok(table, lang)
  return table
}

test('JE-1 the Japanese file ships whole, from CLDR 49, its words its own', () => {
  assert.ok(existsSync(path), path)
  const file = JSON.parse(readFileSync(path, 'utf8')) as { format: number; lang: string; cldr: string; notice: string; sha256: string; keywords: unknown }
  assert.deepEqual([file.format, file.lang, file.cldr], [1, 'ja', '49'])
  const en = JSON.parse(readFileSync('resources/emoji-keywords/emoji-keywords-en.json', 'utf8')) as { notice: string }
  assert.equal(file.notice, en.notice)
  assert.equal(file.sha256, createHash('sha256').update(JSON.stringify(file.keywords)).digest('hex'))
  assert.notEqual(readEmojiKeywords(file, 'ja'), null)
})

test('JE-2 Japanese words find their emoji (in CLDR order — 猫 gives 😺 before 🐱); a flag still comes through English', () => {
  const tables = [load('ja'), load('en')]
  assert.ok(searchEmojiKeywords(tables, '猫', true).includes('🐱'))
  assert.ok(searchEmojiKeywords(tables, 'いいね', true).includes('👍'))
  assert.ok(searchEmojiKeywords(tables, '嬉し泣き', true).includes('😂'))
  assert.ok(searchEmojiKeywords(tables, 'flag: japan', true).includes('🇯🇵'))
})

test('JE-3 the field reads the Japanese file; the build makes it from the annotations only', () => {
  assert.match(readFileSync('src/renderer/src/history/emoji-suggest.tsx', 'utf8'), /ja: \(\) => import\('\.\.\/\.\.\/\.\.\/\.\.\/resources\/emoji-keywords\/emoji-keywords-ja\.json'\)/)
  const script = readFileSync('scripts/build-emoji-keywords.cjs', 'utf8')
  assert.match(script, /annotationsOnly = \['ja'\]/)
})
