import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// P2 gaps-22 #11 (reports/desktop/2026-12-06-p2-gaps-22.md) @42f8a36d4: the chat menu's «자동 삭제» did not say the period on, and stood
// greyed for one who may not change it. tdesktop leaves it out for them and writes the period at its right
// (Filler::addTTLSubmenu, window/window_peer_menu.cpp:1654-1668 — validator.can(), '\t' + FormatTTLTiny).
test('G22D-1 the chat menu\'s «자동 삭제» is for one who may change it, its period at the right', () => {
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(widget, /dialog && !secret && !service && canChangeAutoDelete\(dialog, accountUid\) \? \{ label: tr\('자동 삭제'\), detail: autoDeleteTinyText\(dialog\.autoDeleteSeconds\) \?\? undefined, icon: <Timer size=\{18\} \/>, onSelect: \(\) => showChatAutoDeleteBox\(accountUid, dialog\) \} : null/)
  const menu = readFileSync('src/renderer/src/ui/popup-menu.tsx', 'utf8')
  assert.match(menu, /export interface MenuAction \{ label: string; detail\?: string;/)
  assert.match(menu, /<span>\{entry\.label\}<\/span>\{entry\.detail && <span className="menu-detail">\{entry\.detail\}<\/span>\}/)
  assert.match(readFileSync('src/renderer/src/styles/ui.css', 'utf8'), /\.popup-menu button\[role=menuitem\] \.menu-detail \{ margin-left: auto;/)
})
