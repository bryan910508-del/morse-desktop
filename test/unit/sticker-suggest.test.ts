import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { maxStickerSuggestions, singleEmoji, stickerSuggestions } from '../../src/shared/sticker-suggest'
import type { StickerPack } from '../../src/shared/sticker-packs'
import { defaultPreferences } from '../../src/shared/model'
import { preferencePatch } from '../../src/shared/validation'

// gaps-4 #11 (review 11-28 14:1x 1): typing one emoji suggests nothing, where tdesktop's field shows the stickers of that
// emoji when its whole text is that one emoji and stickers can be sent there (field_autocomplete.cpp:2102-2117
// updateStickersByEmoji → showStickers :428 → getStickerSuggestions :461-). The emoji each sticker of an installed set is
// listed under is already this window's (stickerSets/{setId}.stickers[].emoji, sticker-pack-read.ts:27 — the first, B527);
// nothing new is read. Neither phone suggests stickers this way (iOS · Android read only).

const pack = (id: string, items: [string, string][]): StickerPack => ({ id, ownerUid: 'u', ownerName: '', title: id, items: items.map(([itemId, emoji]) => ({ id: itemId, kind: 'png', path: `sticker_sets/${id}/${itemId}.png`, emoji, bytes: 1 })) })

test('one emoji and nothing else is the question; its variation selector does not matter', () => {
  assert.equal(singleEmoji('😀'), '😀')
  assert.equal(singleEmoji(' 👍 '), '👍')
  assert.equal(singleEmoji('❤️'), '❤')
  assert.equal(singleEmoji('❤'), '❤')
  assert.equal(singleEmoji('👍🏽'), '👍🏽')
  assert.equal(singleEmoji('👨‍👩‍👧'), '👨‍👩‍👧')
  assert.equal(singleEmoji('😀😀'), null)
  assert.equal(singleEmoji('a😀'), null)
  assert.equal(singleEmoji('hi'), null)
  assert.equal(singleEmoji('1'), null)
  assert.equal(singleEmoji(''), null)
})

test('the installed sets’ stickers of that emoji, the sets in their order, each once, up to the cap', () => {
  const packs = [pack('a', [['a1', '❤️'], ['a2', '😀']]), pack('b', [['b1', '❤'], ['b2', '❤️']])]
  assert.deepEqual(stickerSuggestions(packs, '❤').map(entry => entry.item.id), ['a1', 'b1', 'b2'])
  assert.deepEqual(stickerSuggestions(packs, '😀').map(entry => entry.item.id), ['a2'])
  assert.deepEqual(stickerSuggestions(packs, '🔥'), [])
  assert.equal(maxStickerSuggestions, 50)
  const many = pack('m', Array.from({ length: 80 }, (_, index) => [`m${index}`, '😀'] as [string, string]))
  assert.equal(stickerSuggestions([many], '😀').length, 50)
})

test('the field: a strip of them over the field while it holds one emoji and stickers can go; a press sends and empties it', () => {
  const compose = readFileSync('src/renderer/src/history/compose.tsx', 'utf8')
  assert.match(compose, /const suggested = canAttach && !editing && suggestByEmoji \? stickerSuggestions\(stickerPacks \?\? \[\], singleEmoji\(value\) \?\? ''\) : \[\]/)
  assert.match(compose, /onClick=\{\(\) => \{ change\(''\); void sendPackSticker\(entry\.pack\.id, entry\.item\.id\) \}\}/)
})

// Review 11-28 15:2x ③: tdesktop's «Suggest stickers by emoji» (settings_chat.cpp:1517-1523), an app setting on by default
// (core_settings.h:494-498 · :1134) that the strip follows (data_stickers.cpp:1459, field_autocomplete.cpp:2106).
test('a setting turns the suggestions off: on by default, kept as a preference, the strip follows it', () => {
  assert.equal(defaultPreferences.suggestStickersByEmoji, true)
  assert.deepEqual(preferencePatch({ suggestStickersByEmoji: false }), { suggestStickersByEmoji: false })
  assert.throws(() => preferencePatch({ suggestStickersByEmoji: 'no' }))
  const compose = readFileSync('src/renderer/src/history/compose.tsx', 'utf8')
  assert.match(compose, /const suggestByEmoji = useDesktop\(snapshot => snapshot\?\.preferences\.suggestStickersByEmoji \?\? true\)/)
  const settings = readFileSync('src/renderer/src/settings/settings-box.tsx', 'utf8')
  assert.match(settings, /<Toggle label=\{tr\('이모지로 스티커 추천'\)\} checked=\{preferences\.suggestStickersByEmoji\} onChange=\{value => update\(\{ suggestStickersByEmoji: value \}\)\} \/>/)
})
