import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// Review 11-30 18:0x ③ (2-04 release review, P3, 2-18): the emoji panel of a comment (EmojiPanel) and the chat's
// EntityPanel closed on a window keydown of their own, while the app's shortcut «back» ran on the same Esc — the comments
// pane (channel-section.tsx, 90) or the chat closed beneath the panel, and a box opened above the panel (100) closed with
// it. One Esc closes only what is on top: tdesktop hands Escape to the one widget that has it (HistoryWidget::keyPressEvent
// takes it only with focus, history_widget.cpp:9254-9259), and Morse's shortcut stack gives «back» to the
// highest owner (shortcuts.ts dispatchShortcut). The panels take «back» at 95: above the comments pane and the chat, below
// boxes and menus; the entity panel's sticker set picker goes first, then the panel.

test('the panels close by the shortcut stack at 95, not by a window keydown of their own', () => {
  const panel = readFileSync('src/renderer/src/history/entity-panel.tsx', 'utf8')
  assert.doesNotMatch(panel, /addEventListener\('keydown'/)
  assert.equal((panel.match(/useShortcut\((?:inBox \? 95 \+ inBoxLevel : )?95, command => \{/g) ?? []).length, 2)
  // #609: in the box a post is written in, its Esc goes before the box's own (100), and a click elsewhere in that box closes it.
  assert.ok(95 + Number(/const inBoxLevel = (\d+)/.exec(panel)![1]) > 100)
  assert.match(panel, /const box = target\.closest\('\.layer'\)\n\s+if \(box && box !== root\.current\?\.closest\('\.layer'\)\) return/)
  // Review 12-02 15:3x ③: the tone picker is the emoji grid's, one for both panels (b0218-comment-emoji-tones), and takes
  // «back» at 96 — above the panels, so it still closes first.
  // #143 (merged in the next bundle over the one grid): each panel's Esc empties a search being typed first.
  assert.match(panel, /if \((?:!open \|\| )?command !== 'back'\) return false\n\s+if \(search\.clear\(\)\) return true\n\s+onClose\(\); return true/)
  assert.match(panel, /if \(command !== 'back'\) return false\n\s+if \(first\(\)\) return true\n\s+onClose\(\); return true/)
  assert.match(panel, /useShortcut\((?:inBox \? 96 \+ inBoxLevel : )?96, command => \{\n\s+if \(command !== 'back' \|\| !pickerOpen\.current(?: \|\| emojiBox\.current\?\.closest\('\.entity-panel\.closed'\))?\) return false\n\s+setPicker\(null\); return true/)
  const layers = readFileSync('src/renderer/src/ui/layers.tsx', 'utf8'), section = readFileSync('src/renderer/src/channels/channel-section.tsx', 'utf8')
  assert.match(layers, /useShortcut\(100, command/)
  assert.match(section, /useShortcut\(90, command/)
})
