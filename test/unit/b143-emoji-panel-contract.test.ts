import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as keywords from '../../src/shared/emoji-keywords'

// Review 12-02 15:0x ① (backlog #143): the Desktop panel search taken to the three apps' contract (contracts/emoji-panel-search.md,
// settled 12-02 12:0x). §4: emojiPanelSearch(tables, text) → null (not a search: the panel as it is) or a list (empty = «없음») —
// null when nothing is left once folded or no table could be read (§2 «표 없음 = 판 그대로»; b6b4fbac said «없음»); over 30
// UTF-16 units once folded finds nothing; else every word that starts with it, at most 240. The vectors are the contract's, read
// from the carried files by Android (c9660cec) and matched by iOS (621e8ab6) and Android (570c7235): one answer in all three.
// §2 back: Esc while searching (something typed, or the field has focus) closes the search — the text emptied, the field left,
// the message field focused (Telegram-Android hidePopup(byBackButton), ChatActivityEnterView.java:13010-13018) — else the panel.
type PanelSearch = (tables: readonly keywords.EmojiKeywordTable[], typed: string) => string[] | null
const search = (keywords as unknown as { emojiPanelSearch: PanelSearch }).emojiPanelSearch
const back = (keywords as unknown as { emojiSearchBack?(typed: string, focused: boolean): 'search' | 'panel' }).emojiSearchBack
const read = (lang: string): keywords.EmojiKeywordTable => {
  const table = keywords.readEmojiKeywords(JSON.parse(readFileSync(`resources/emoji-keywords/emoji-keywords-${lang}.json`, 'utf8')), lang)
  assert.ok(table, lang)
  return table!
}

test('C-1 the contract\'s vectors on the carried files (§4)', () => {
  const ko = read('ko'), en = read('en'), ru = read('ru')
  const vectors: [string, keywords.EmojiKeywordTable[], number, string[]][] = [
    ['하트', [ko, en], 29, ['😍', '😘', '💘', '💝', '💖']],
    ['thumb', [en], 3, ['🫰', '👍', '👎']],
    ['웃', [ko, en], 8, ['😄', '😆', '🤣', '😂', '☺️']],
    ['  Red   HEART ', [en], 1, ['❤️']],
    ['сердц', [ru, en], 28, ['💞', '💕', '💝', '💖', '💗']],
    ['고양이', [ko, en], 2, ['🐈', '🐱']],
    ['a', [en], 240, ['💯', '🆎', '🔥', '🫵', '🌆']],
    ['zzqx', [en], 0, []],
  ]
  for (const [typed, tables, count, first] of vectors) {
    const found = search(tables, typed)
    assert.ok(found, typed)
    assert.equal(found!.length, count, typed)
    assert.deepEqual(found!.slice(0, 5), first, typed)
  }
  assert.deepEqual(search([read('en')], 'a'.repeat(31)), [], '31 units: nothing found')
})

test('C-2 not a search: empty once folded, or no table read (§2 «표 없음 = 판 그대로»)', () => {
  const en = read('en')
  assert.equal(search([en], ''), null)
  assert.equal(search([en], '   '), null)
  assert.equal(search([], '하트'), null, 'no table: the panel as it is, not «없음»')
  assert.equal(search([[]], '하트'), null, 'every table empty: the panel as it is')
})

test('C-3 back: the search first while something is typed or the field has focus, then the panel (§2)', () => {
  assert.equal(typeof back, 'function', 'emojiSearchBack')
  assert.equal(back!('하트', false), 'search')
  assert.equal(back!('', true), 'search')
  assert.equal(back!('하트', true), 'search')
  assert.equal(back!('', false), 'panel')
})

test('C-4 the panels: the field\'s focus counts, closing the search gives the message field its caret, the sticker tab empties it', () => {
  const panel = readFileSync('src/renderer/src/history/entity-panel.tsx', 'utf8')
  assert.match(panel, /emojiSearchBack\(state\.current\.query, state\.current\.focused\) !== 'search'/)
  assert.match(panel, /set\(''\); field\.current\?\.blur\(\); focusField\(\); return true/)
  assert.match(panel, /onFocus=\{\(\) => search\.focused\(true\)\} onBlur=\{\(\) => search\.focused\(false\)\}/)
  assert.match(panel, /onClick=\{\(\) => \{ (?:setTab|choose)\('stickers'\); search\.set\(''\) \}\}/)
  assert.match(panel, /useMemo\(\(\) => emojiPanelSearch\(tables \?\? \[\], query\), \[tables, query\]\)/, 'no table yet: the panel as it is')
  const callers: [string, RegExp][] = [
    ['src/renderer/src/history/compose.tsx', /<EntityPanel accountUid=\{accountUid\} (?:open=\{entities\} )?place=\{\{ kind: 'chat', chatId \}\}[^\n]*\n[^\n]*focusField=\{\(\) => field\.current\?\.focus\(\)\}/],
    ['src/renderer/src/channels/channel-inquiry-panel.tsx', /<EntityPanel accountUid=\{accountUid\} (?:open=\{entities\} )?place=\{sheetPlace\} onEmoji=\{insertEmoji\} focusField=\{\(\) => field\.current\?\.focus\(\)\}/],
    ['src/renderer/src/channels/channel-comments-panel.tsx', /<EmojiPanel onEmoji=\{insertEmoji\} onClose=\{\(\) => setEmojis\(false\)\} focusField=\{\(\) => field\.current\?\.focus\(\)\} \/>/],
  ]
  for (const [file, pattern] of callers) assert.match(readFileSync(file, 'utf8'), pattern, file)
})
