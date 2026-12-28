import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as search from '../../src/shared/sticker-search'

// P2 gaps-14 #2 (reports/desktop/2026-12-06-p2-gaps-14.md, review 12-06 04:4x «정함») @42f8a36d4: the sticker tab has a search field —
// tdesktop's local half: the words become emoji by the emoji keywords and the installed sets' stickers with those emoji are listed
// (StickersListWidget::setupSearch · searchForSets → Stickers::getListByEmoji, stickers_list_widget.cpp:261-263 · :690-712 ·
// :3997-4007). The server half (finding sets not installed, messages.searchStickerSets) Morse has no server for — left out, (a).
const pack = (id: string, items: [string, string][]) => ({ id, title: id, items: items.map(([itemId, emoji]) => ({ id: itemId, emoji })) })

test('G14H-1 the words or a typed emoji give the emoji; the installed stickers with them follow, in the emoji\'s order', () => {
  const words = (search as unknown as Record<string, unknown>).stickerSearchEmoji as ((query: string, keywordEmoji: readonly string[] | null) => string[]) | undefined
  const find = (search as unknown as Record<string, unknown>).stickersForEmoji as ((packs: unknown[], emoji: readonly string[]) => { pack: { id: string }; item: { id: string } }[]) | undefined
  assert.equal(typeof words, 'function', 'sticker-search.ts stickerSearchEmoji'); assert.equal(typeof find, 'function', 'sticker-search.ts stickersForEmoji')
  assert.deepEqual(words!('고양이', ['🐱', '😺']), ['🐱', '😺'], 'words: the keywords\' emoji')
  assert.deepEqual(words!(' ❤️ ', ['x']), ['❤️'], 'an emoji typed: that emoji')
  assert.deepEqual(words!('없는말', null), [])
  const packs = [pack('a', [['1', '😺'], ['2', '🐶'], ['3', '❤']]), pack('b', [['4', '🐱🎉'], ['5', '😺']])]
  assert.deepEqual(find!(packs, ['🐱', '😺']).map(hit => `${hit.pack.id}/${hit.item.id}`), ['b/4', 'a/1', 'b/5'], 'by the emoji first, then the sets\' order')
  assert.deepEqual(find!(packs, ['❤️']).map(hit => hit.item.id), ['3'], 'the variation selector does not part them')
  assert.deepEqual(find!(packs, []), [])
})

test('G14H-2 the sticker tab shows the field; found stickers send from their set, with their menu and the hold', () => {
  const panel = readFileSync('src/renderer/src/history/entity-panel.tsx', 'utf8')
  assert.match(panel, /const found = tab === 'stickers' && search\.query\.trim\(\) \? stickersForEmoji\(packs \?\? \[\], stickerSearchEmoji\(search\.query, search\.results\)\) : null/)
  assert.match(panel, /<EmojiSearchField search=\{search\} label=\{tr\('스티커 검색'\)\} \/>/)
  assert.match(panel, /data-hold=\{`s:\$\{hit\.pack\.id\}:\$\{hit\.item\.id\}`\} aria-label=\{stickerName\(hit\.item\.emoji\)\} title=\{hit\.item\.emoji \|\| undefined\} onClick=\{\(\) => onPackSticker\(hit\.pack\.id, hit\.item\.id\)\}/)
  assert.match(panel, /tr\('스티커를 찾지 못했어요'\)/)
  for (const file of ['en', 'ru', 'ja']) {
    const table = JSON.parse(readFileSync(`src/shared/i18n/${file}.json`, 'utf8')) as Record<string, string>
    for (const key of ['스티커 검색', '스티커를 찾지 못했어요']) assert.ok(table[key], `${file}: ${key}`)
  }
})
