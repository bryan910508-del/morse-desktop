import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { groupEmoji, keepVariant, shownEmoji } from '../../src/renderer/src/history/emoji-variants'
import emojis from '../../src/renderer/src/history/emoji-data.json'

// backlog #70 (P2 gaps 11-27 second round ②, review 19:0x): the emoji panel shows each emoji once, in the skin tone
// chosen for it, and a press held (or a right click) on one with tones offers them, as tdesktop's EmojiListWidget —
// sections hold the base emoji looked up in the saved variant (chat_helpers/emoji_list_widget.cpp:1897-1900
// lookupEmojiVariant), showPicker for one with variants (:3083-3110), colorChosen → saveEmojiVariant (:3316-3335). The picker
// opens on a right click and, since review 12-02 15:0x ③, on a press (b0218-emoji-hold-all-tones.test.ts) — its one timer
// always cleared (sticker-panel-release.test.ts).

test('the panel\'s emoji: one cell for an emoji and its tones; every tone still reachable', () => {
  const list = emojis as string[]
  const grouped = groupEmoji(list)
  assert.ok(grouped.cells.length < 2000, `${grouped.cells.length} cells`)
  assert.equal(grouped.cells.filter(cell => cell === '👍').length, 1)
  assert.ok(!grouped.cells.includes('👍🏽'), 'a tone is not a cell of its own')
  assert.deepEqual(grouped.variants.get('👍'), ['👍', '👍🏻', '👍🏼', '👍🏽', '👍🏾', '👍🏿'])
  const reachable = new Set([...grouped.cells, ...[...grouped.variants.values()].flat()])
  for (const emoji of list) assert.ok(reachable.has(emoji), `${emoji} reachable`)
  assert.equal(grouped.variants.get('😀'), undefined, 'no tones, no picker')
})

test('the cell shows the tone kept for it; a choice is kept for that emoji only', () => {
  const grouped = groupEmoji(emojis as string[])
  assert.equal(shownEmoji('👍', {}, grouped), '👍')
  const kept = keepVariant({}, '👍', '👍🏾', grouped)
  assert.deepEqual(kept, { '👍': '👍🏾' })
  assert.equal(shownEmoji('👍', kept, grouped), '👍🏾')
  assert.equal(shownEmoji('👋', kept, grouped), '👋', 'another emoji keeps its own')
  assert.deepEqual(keepVariant(kept, '👍', '👍', grouped), {}, 'the base again: nothing kept')
  assert.deepEqual(keepVariant({}, '👍', '😀', grouped), {}, 'not one of its tones: refused')
  assert.equal(shownEmoji('👍', { '👍': '😀' }, grouped), '👍', 'a kept value that is not its tone is ignored')
})

test('the panel: cells from the groups, the picker on a right click, no interval', () => {
  const panel = readFileSync('src/renderer/src/history/entity-panel.tsx', 'utf8')
  assert.match(panel, /grouped\.cells\.map\(base => \{ const shown = shownEmoji\(base, variants, grouped\)/)
  assert.match(panel, /onContextMenu=\{event => \{ if \(grouped\.variants\.has\(base\)\) \{ event\.preventDefault\(\); openPicker\(base, event\.currentTarget\) \} \}\}/)
  assert.match(panel, /className="entity-emoji-picker" role="menu"/)
  assert.match(panel, /setVariants\(saveEmojiVariant\(variants, at\.base, variant, grouped\)\)/)
  assert.doesNotMatch(panel, /setInterval/)
  const css = readFileSync('src/renderer/src/styles/history.css', 'utf8')
  assert.match(css, /\.entity-emoji button\.toned::after \{/)
})
