import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// P2 gaps-14 #7 (reports/desktop/2026-12-06-p2-gaps-14.md, overnight «더») @42f8a36d4: the third column (info, search) is as wide as the
// person drags it, between its narrowest and widest (MainWidget::ensureThirdColumnResizeAreaCreated, mainwidget.cpp:2917-2932 —
// setThirdColumnWidth clamped to columnMinimalWidthThird … columnMaximalWidthThird, saved). Kept on this device, as the list's width.
test('G14E-1 a resizer on the third column\'s edge; its width kept and clamped; the window still gives the chat its room', () => {
  const ui = readFileSync('src/renderer/src/app/ui.ts', 'utf8')
  assert.match(ui, /thirdWidth: number/)
  assert.match(ui, /setThirdWidth\(width: number\): void \{\n\s*const thirdWidth = Math\.round\(Math\.min\(392, Math\.max\(292, width\)\)\)/)
  assert.match(ui, /localStorage\.setItem\('morse\.thirdWidth', String\(thirdWidth\)\)/)
  const window = readFileSync('src/renderer/src/window/main-window.tsx', 'utf8')
  assert.match(window, /Math\.min\(thirdMax, thirdSpace, storedThird \|\| thirdMax\)/)
  assert.match(window, /\{third > 0 && panel && <ColumnResizer width=\{third\} grows=\{-1\} label=\{tr\('정보 칸 너비 조절'\)\} onWidth=\{width => controller\.setThirdWidth\(width\)\} \/>\}/)
  assert.match(window, /<ColumnResizer width=\{left\} grows=\{1\} label=\{tr\('대화 목록 너비 조절'\)\} onWidth=\{width => controller\.setDialogsWidth\(width\)\} \/>/)
  for (const file of ['en', 'ru', 'ja']) {
    const table = JSON.parse(readFileSync(`src/shared/i18n/${file}.json`, 'utf8')) as Record<string, string>
    assert.ok(table['정보 칸 너비 조절'], file)
  }
})
