import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// P2 gaps-59 (night queue «스스로», reports/desktop/2026-12-15-p2-gaps-59.md): paste · drop — S, no new words.
const read = (path: string): string => readFileSync(path, 'utf8')

// D1: a file (not a picture) dragged showed «파일로 보내기» on the top half only — dropped on the lower half, nothing; tdesktop's
// zone is the whole chat then (history/history_drag_area.cpp:166-168).
test('G59-D1 a file-only drag gives «파일로 보내기» the whole chat', () => {
  assert.match(read('src/renderer/src/history/history-widget.tsx'), /<div className=\{`drop-zone\$\{dropFilesOnly \? ' full' : ''\}\$\{dragging === 'file' \? ' active' : ''\}`\} data-drop-mode="file">/)
  assert.match(read('src/renderer/src/styles/history.css'), /\.drop-zone\.disabled, \.drop-zone\.full \{ grid-row: span 2 \}/)
})

// D2: files dropped from Finder left the window behind — Enter went to Finder; tdesktop raises its window
// (history_widget.cpp:710-717 Window::ActivateWindow).
test('G59-D2 a drop brings the window forward', () => {
  assert.match(read('src/main/index.ts'), /if \(screenLocked\) throw new Error\(tr\('화면 잠금을 해제한 뒤 다시 놓아 주세요\.'\)\)\n(?:\s*\/\/[^\n]*\n)?\s*showWindow\(\)\n\s*return accounts\.requireActive\(identifier\(uid\)\)\.dropAttachments/)
})

// P1: a picture pasted where nothing can be attached did nothing; tdesktop says so (history_widget.cpp:7986-7991 · :7837-7849).
test('G59-P1 a picture pasted where nothing attaches says so', () => {
  assert.match(read('src/renderer/src/history/compose.tsx'), /if \(files\.length && \(!canAttachFiles \|\| editing\) && !event\.clipboardData\?\.getData\('text\/plain'\)\) \{ event\.preventDefault\(\); controller\.toast\(tr\('지금은 이 대화에 첨부할 수 없습니다'\)\); return \}/)
})
