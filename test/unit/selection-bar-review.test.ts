import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { selectionBarShown } from '../../src/shared/message-selection'

// Self-review of the selection bar (reports/desktop/2026-11-19-selection-bar.md «덧»), CONFIRMED:
// B1 — «메시지 선택» (the chat menu's row, iOS's entry; tdesktop's top bar has none) starts a selection of nothing, and the
// bar showed nothing to leave it by. B2 — an inquiry room whose chosen messages went away (deleted, auto-delete) stayed
// selecting with no bar, and its menu has no «선택 해제». So a selection with nothing chosen shows the bar with «취소»
// only; a selection with something chosen follows tdesktop (no action every one can do → no bar).
test('B1 · B2: a selection of nothing shows «취소»; something chosen with nothing to do shows no bar', () => {
  assert.equal(selectionBarShown(false, 0, []), false)
  assert.equal(selectionBarShown(true, 0, []), true, 'nothing chosen yet, or the chosen ones gone')
  assert.equal(selectionBarShown(true, 2, []), false, 'tdesktop showSelectedState')
  assert.equal(selectionBarShown(true, 2, [{ kind: 'forward', label: '전달 2' }]), true)
})

// B3 — what the selection bar replaces follows the bar, not the selection: the one-column back button and the peer bar.
test('B3: the back button and the peer bar follow the bar; both rooms use the same rule', () => {
  const chat = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8'), inquiry = readFileSync('src/renderer/src/channels/channel-inquiry-panel.tsx', 'utf8')
  for (const [name, source] of [['chat', chat], ['inquiry', inquiry]] as const) {
    assert.match(source, /const barShown = selectionBarShown\(selection !== null, selected\.length, barButtons\)/, name)
    assert.match(source, /\{barShown \? <SelectionBar buttons=\{barButtons\}/, name)
  }
  assert.match(chat, /\{oneColumn && !barShown && <button className="icon-button(?: back-button)?" aria-label=\{tr\('대화 목록으로'\)\}/)
  assert.match(chat, /dialog\.kind === 'direct' && !service && !barShown && <PeerBar/)
})
