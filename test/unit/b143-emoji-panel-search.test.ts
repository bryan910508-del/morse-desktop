import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as keywords from '../../src/shared/emoji-keywords'

// Review 12-01 14:2x queue ① (backlog #143): the emoji panel has a search field, as tdesktop's emoji list does
// (EmojiListWidget::setupSearch · applyNextSearchQuery, emoji_list_widget.cpp:637-760; its field ui/controls/tabbed_search.cpp
// :295) and Telegram-Android's (EmojiView.java:771 · :1924-1939): what is typed finds emoji by keyword — every word that starts
// with it — from the CLDR tables the strip reads (#90); empty, the panel is as before; nothing found says so
// (emoji_list_widget.cpp:3958). Both panels: the chat's (emoji and stickers) and a comment's (emoji alone). Esc empties the
// field before it closes the panel.
const search = (keywords as unknown as { emojiPanelSearch?(tables: readonly keywords.EmojiKeywordTable[], typed: string): string[] | null }).emojiPanelSearch
const table: keywords.EmojiKeywordTable = [['grin', ['😀']], ['grinning', ['😁', '😀']], ['heart', ['❤️']]]

test('E-1 every keyword that starts with what is typed, folded; nothing for empty or too long', () => {
  assert.equal(typeof search, 'function', 'emojiPanelSearch')
  assert.deepEqual(search!([table], 'gri'), ['😀', '😁'])
  assert.deepEqual(search!([table], '  GRI '), ['😀', '😁'])
  assert.deepEqual(search!([table], 'heart'), ['❤️'])
  assert.deepEqual(search!([table], 'x'), [])
  assert.equal(search!([table], '   '), null)  // contract §4: nothing left once folded is not a search (b143-emoji-panel-contract C-2)
  assert.deepEqual(search!([table], 'g'.repeat(31)), [])
})

test('E-2 the shipped tables answer in Korean and English', () => {
  const read = (lang: string) => keywords.readEmojiKeywords(JSON.parse(readFileSync(`resources/emoji-keywords/emoji-keywords-${lang}.json`, 'utf8')), lang)
  const en = read('en'), ko = read('ko')
  assert.ok(en && ko)
  assert.ok(search!([en!], 'heart')!.length > 1)
  assert.ok(search!([ko!, en!], '하트')!.length > 0)
  assert.ok(search!([en!], 'face')!.length <= 240)
})

test('E-3 both panels carry the field; Esc empties it first; the words are in en and ru', () => {
  const panel = readFileSync('src/renderer/src/history/entity-panel.tsx', 'utf8')
  // Over the one grid (review 12-02 15:3x ③): EmojiGrid draws the field for both panels.
  assert.equal((panel.match(/<EmojiSearchField search=\{search\} \/>/g) ?? []).length, 1)
  assert.equal((panel.match(/<EmojiGrid pick=\{pick\} recent=\{recent\} search=\{search\}(?: inBox=\{inBox\})? \/>/g) ?? []).length, 2)
  assert.match(panel, /if \((?:!open \|\| )?command !== 'back'\) return false\n\s*if \(search\.clear\(\)\) return true\n\s*onClose\(\); return true/)
  assert.match(panel, /useAwayClose\(root, onClose, inBox, search\.clear\)/)
  assert.match(panel, /placeholder=\{tr\('검색'\)\}/)
  for (const lang of ['en', 'ru']) {
    const words = JSON.parse(readFileSync(`src/shared/i18n/${lang}.json`, 'utf8')) as Record<string, string>
    for (const key of ['이모지 검색', '이모지를 찾지 못했어요', '검색']) assert.ok(words[key], `${lang}: ${key}`)
  }
})
