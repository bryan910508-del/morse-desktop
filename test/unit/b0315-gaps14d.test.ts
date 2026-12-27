import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { shortcutFor, shortcutLabel, type ShortcutInput } from '../../src/shared/shortcuts'

// P2 gaps-14 #13 (reports/desktop/2026-12-06-p2-gaps-14.md, overnight «더») @42f8a36d4: Ctrl/⌘+\ opens the chat list's menu for the row
// chosen — by the keyboard or under the pointer — at the row (Command::ShowChatMenu, core/shortcuts.cpp:541 → InnerWidget::showPeerMenu,
// dialogs_widget.cpp:1898-1904 · dialogs_inner_widget.cpp:2010-2023, `_selected`); none chosen, nothing.
const key = (over: Partial<ShortcutInput>): ShortcutInput => ({ key: '', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...over })

test('G14D-1 Ctrl/⌘+\\ is the chat menu on both platforms, by the key\'s place too', () => {
  assert.equal(shortcutFor(key({ key: '\\', code: 'Backslash', metaKey: true }), 'macOS'), 'chat-menu')
  assert.equal(shortcutFor(key({ key: '\\', code: 'Backslash', ctrlKey: true }), 'Windows'), 'chat-menu')
  assert.equal(shortcutFor(key({ key: '₩', code: 'Backslash', metaKey: true }), 'macOS'), 'chat-menu', 'a Korean layout')
  assert.equal(shortcutFor(key({ key: '\\', code: 'Backslash' }), 'Windows'), null, 'not without Ctrl')
  assert.match(shortcutLabel('chat-menu' as never, 'macOS'), /⌘/)
})

test('G14D-2 the list opens the menu of the row chosen — focused, else under the pointer', () => {
  const widget = readFileSync('src/renderer/src/dialogs/dialogs-widget.tsx', 'utf8')
  assert.match(widget, /if \(command !== 'chat-menu'\) return false/)
  assert.match(widget, /const row = document\.activeElement\?\.closest<HTMLElement>\('\.dialog-row\[data-chat-id\]'\) \?\? document\.querySelector<HTMLElement>\('\.dialog-row\[data-chat-id\]:hover'\)/)
  assert.match(widget, /openMenu\(dialog, pointFor\(null, row\)\); return true/)
  for (const file of ['en', 'ru', 'ja']) {
    const table = JSON.parse(readFileSync(`src/shared/i18n/${file}.json`, 'utf8')) as Record<string, string>
    assert.ok(table['대화 메뉴'], file)
  }
})
