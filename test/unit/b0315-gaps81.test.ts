import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'

// P2 gaps-81 M1/M2: a text field's right-click menu gave Electron's role items with no label — Electron's words are English (the app
// menu already names them, gaps-38 ⑥) — and no «삭제». tdesktop's field menu is in the app's language and has Delete
// (lang/lang_translator.cpp:26-33 → lng_mac_menu_delete).
test('G81-M1 a text field\'s menu is in the app\'s words and has «삭제»', () => {
  const index = readFileSync('src/main/index.ts', 'utf8')
  assert.match(index, /\[\.\.\.suggestions, \{ role: 'undo', label: tr\('실행 취소'\), enabled: flags\.canUndo \}, \{ role: 'redo', label: tr\('다시 실행'\), enabled: flags\.canRedo \}, \{ type: 'separator' \},\n\s+\{ role: 'cut', label: tr\('잘라내기'\), enabled: !password && flags\.canCut \}, \{ role: 'copy', label: tr\('복사'\), enabled: !password && flags\.canCopy \},\n\s+\{ role: 'paste', label: tr\('붙여넣기'\), enabled: flags\.canPaste \}, \{ role: 'delete', label: tr\('삭제'\), enabled: flags\.canDelete \}, \{ type: 'separator' \}, \{ role: 'selectAll', label: tr\('모두 선택'\), enabled: flags\.canSelectAll \}\]/)
  assert.match(index, /: params\.selectionText && !password \? \[\{ role: 'copy', label: tr\('복사'\), enabled: flags\.canCopy \}, \{ role: 'selectAll', label: tr\('모두 선택'\), enabled: flags\.canSelectAll \}\] : \[\]/)
})
