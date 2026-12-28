import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// Review 12-02 15:3x ③ (P3, observed with 463557ba): a comment's emoji panel listed every skin tone as a cell of its own
// (EmojiGrid over emoji-data.json, 3705 cells), while the chat's grouped them with a picker (#70). tdesktop's comment field
// opens the same TabbedSelector as a chat (history_view_compose_controls.cpp:1259-1261), whose one EmojiListWidget groups
// the tones and keeps the picker, the held press and the colour-all button (emoji_list_widget.cpp:2867-2877 · :3083-3110 ·
// :3129-3133). So the emoji half is one widget for both panels, its picker closing first on Esc.
const panel = readFileSync('src/renderer/src/history/entity-panel.tsx', 'utf8')
const grid = panel.slice(panel.indexOf('function EmojiGrid('), panel.indexOf('export function EmojiPanel('))

test('T-1 one emoji grid for the chat\'s panel and a comment\'s: tones grouped, the picker, the held press, «기본 피부색»', () => {
  assert.ok(grid.length > 0, 'EmojiGrid')
  assert.match(grid, /grouped\.cells\.map\(base => \{ const shown = shownEmoji\(base, variants, grouped\)/)
  assert.doesNotMatch(grid, /\(emojis as string\[\]\)\.map/, 'not every tone as a cell')
  assert.match(grid, /onPointerDown=\{event => press\(base, event\)\}/)
  assert.match(grid, /className="entity-emoji-all"/)
  assert.match(grid, /className="entity-emoji-picker" role="menu"/)
  // Bundle 0315 (#143 over it): the grid also carries the panel's search.
  assert.equal((panel.match(/<EmojiGrid pick=\{pick\} recent=\{recent\} search=\{search\}(?: inBox=\{inBox\})? \/>/g) ?? []).length, 2, 'both panels draw it')
  assert.equal((panel.match(/grouped\.cells\.map/g) ?? []).length, 1, 'drawn in one place')
})

test('T-2 Esc: the open picker first (its own «back» above the panels\' 95), then the panel', () => {
  assert.match(grid, /useShortcut\((?:inBox \? 96 \+ inBoxLevel : )?96, command => \{\n\s+if \(command !== 'back' \|\| !pickerOpen\.current(?: \|\| emojiBox\.current\?\.closest\('\.entity-panel\.closed'\))?\) return false\n\s+setPicker\(null\); return true\n\s+\}\)/)
})
