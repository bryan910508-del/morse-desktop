import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { selectionBarButtons } from '../../src/shared/message-selection'
import en from '../../src/shared/i18n/en.json'
import ru from '../../src/shared/i18n/ru.json'

// Review 20:4x (reports/desktop/2026-11-19-plan-selection-bar.md), tdesktop 42f8a36d4 history_view_top_bar_widget.cpp: the
// top bar turns into «Forward N · Delete N … Cancel» (:120-123 · :1170-1211, the count inside each button :1515-1517); a
// button shows only when every chosen message can do it (:1488-1490 · :1333-1336), and with nothing to do the bar does not
// come at all (:1482-1485). No copy button (Cmd+C and the menu copy).
test('the buttons: only what every chosen message can do, the count inside, nothing when nothing can be done', () => {
  assert.deepEqual(selectionBarButtons({ forward: true, delete: true }, 3), [{ kind: 'forward', label: '전달 3' }, { kind: 'delete', label: '삭제 3' }])
  assert.deepEqual(selectionBarButtons({ forward: true, delete: false }, 2), [{ kind: 'forward', label: '전달 2' }])
  assert.deepEqual(selectionBarButtons({ forward: false, delete: true }, 1), [{ kind: 'delete', label: '삭제 1' }])
  assert.deepEqual(selectionBarButtons({ forward: false, delete: false }, 4), [], 'no bar')
  assert.deepEqual(selectionBarButtons({ forward: true, delete: true }, 0), [])
  assert.equal((en as Record<string, string>)['전달 {0}'], 'Forward {0}')
  assert.equal((en as Record<string, string>)['삭제 {0}'], 'Delete {0}')
  assert.ok((ru as Record<string, string>)['전달 {0}'] && (ru as Record<string, string>)['삭제 {0}'])
})

test('one bar for a chat and an inquiry room: the actions first, «취소» at the end; no X, no «N개 선택», no copy, nothing disabled', () => {
  const bar = readFileSync('src/renderer/src/history/selection-bar.tsx', 'utf8')
  assert.match(bar, /<div className="selection-bar-actions">[\s\S]*<\/div>\s*<button type="button" className="button flat selection-bar-cancel" onClick=\{onCancel\}>\{tr\('취소'\)\}<\/button>/)
  const chat = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8'), inquiry = readFileSync('src/renderer/src/channels/channel-inquiry-panel.tsx', 'utf8')
  for (const [name, source] of [['chat', chat], ['inquiry', inquiry]] as const) {
    assert.match(source, /barShown \? <SelectionBar buttons=\{barButtons\}/, name)
    assert.doesNotMatch(source, /top-bar-selection|\{0\}개 선택/, name)
    assert.doesNotMatch(source, /disabled=\{!can(Forward|Delete|Copy)Select/, name)
  }
  assert.doesNotMatch(chat, /onClick=\{\(\) => copyMessages\(selected\)\}/, 'no copy button; Cmd+C stays')
  assert.match(chat, /if \(!canCopySelection\) return/, 'Cmd/Ctrl+C with messages chosen still copies')
  assert.match(readFileSync('src/renderer/src/styles/history.css', 'utf8'), /\.selection-bar-button \{[^}]*text-transform: uppercase/)
})

// Esc: the selection goes first, before the side column or the chat (tdesktop HistoryWidget::escape :11015-11025 clears a
// selection before the rest); the window's own Esc (main-window.tsx, priority 0) closes the side column only after.
test('Esc clears a selection before the side column, in a chat and in an inquiry room', () => {
  const chat = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8'), inquiry = readFileSync('src/renderer/src/channels/channel-inquiry-panel.tsx', 'utf8')
  assert.match(chat, /useShortcut\(30, command => \{\n\s*if \(command === 'back' && selection !== null\) \{ setSelection\(null\); return true \}/)
  assert.match(inquiry, /useShortcut\(30, command => \{\n\s*if \(command === 'back' && selection !== null\) \{ setSelection\(null\); return true \}/)
  const window = readFileSync('src/renderer/src/window/main-window.tsx', 'utf8')
  assert.match(window, /useShortcut\(0, command => \{[\s\S]{0,120}case 'back':\n(?:\s*\/\/[^\n]*\n)*\s*if \(state\.right\) \{ if \(!panelBack\(\)\) \{ controller\.setRight\(null\); if \(state\.right === 'search'\) controller\.focusComposer\(\) \} return true \}/)
})
