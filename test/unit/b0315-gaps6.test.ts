import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { composeBarJumps, typesIntoComposer, type KeyTarget } from '../../src/shared/compose-reach'

// P2 gaps-6 (reports/desktop/2026-12-05-p2-gaps-6.md, review 12-05 09:46 ②): three everyday tdesktop ways the chat screen
// lacked. ★1 a letter typed after clicking the message list goes to the field (HistoryInner::keyPressEvent →
// HistoryWidget::tryProcessKeyInput, history_inner_widget.cpp:4402-4404, history_widget.cpp:2688-2698 @42f8a36d4).
// ★2 files dropped anywhere on the chat — the field's bar too — reach the drop areas (SetupDragAreaToContainer(this),
// history_widget.cpp:695, history_drag_area.cpp:146-189). ★3 the edit bar takes you to the message being edited, and the
// reply bar with Ctrl/⌘ or another button to the original (history_widget.cpp:9174-9186).
const plain: KeyTarget = { closest: () => null }
const editable: KeyTarget = { closest: (selector: string) => selector.includes('textarea') ? {} : null }
const key = (value: string, mods: Partial<{ ctrlKey: boolean; metaKey: boolean; altKey: boolean; isComposing: boolean }> = {}) =>
  ({ key: value, ctrlKey: false, metaKey: false, altKey: false, ...mods })

test('G6-1 a character with no modifier but Shift goes to the field; keys, chords, Space and editable targets do not', () => {
  for (const value of ['a', 'Z', '1', '?', '😀']) assert.equal(typesIntoComposer(key(value), plain), true, value)
  for (const value of ['Enter', 'Escape', 'ArrowUp', 'Backspace', 'Tab', 'F5', 'Shift', 'Process', ' ']) assert.equal(typesIntoComposer(key(value), plain), false, value)
  assert.equal(typesIntoComposer(key('c', { metaKey: true }), plain), false)
  assert.equal(typesIntoComposer(key('c', { ctrlKey: true }), plain), false)
  assert.equal(typesIntoComposer(key('c', { altKey: true }), plain), false)
  assert.equal(typesIntoComposer(key('a', { isComposing: true }), plain), false)
  assert.equal(typesIntoComposer(key('a'), editable), false)
  assert.equal(typesIntoComposer(key('a'), null), true)
})

test('G6-2 the message list hands such a key to the chat\'s own field', () => {
  const history = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(history, /<div className="history" ref=\{historyBox\}[^>]*onKeyDown=\{typeIntoComposer\}/)
  assert.match(history, /function typeIntoComposer\(event: ReactKeyboardEvent<HTMLDivElement>\): void \{\n    if \(!typesIntoComposer\(event\.nativeEvent, event\.target instanceof Element \? event\.target : null\)\) return\n    const field = section\.current\?\.querySelector<HTMLTextAreaElement>\('textarea\[data-composer\]'\)/)
})

test('G6-3 the drop areas cover the whole chat, its field\'s bar too', () => {
  const history = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(history, /<section ref=\{section\} className="history-widget" [^>]*aria-label=\{tr\('\{0\} 대화', \[title\]\)\} onDragEnter=\{dragOver\} onDragOver=\{dragOver\} onDrop=\{drop\}/)
  assert.doesNotMatch(history, /<div className="history" [^>]*onDrop=/)
  // The overlay is the section's own last child, after the field.
  const overlay = history.indexOf('<div className="drop-overlay">'), compose = history.indexOf('<Compose accountUid')
  assert.ok(compose > 0 && overlay > compose, 'overlay after the field')
})

test('G6-4 the edit bar jumps on any press; the reply bar on Ctrl/⌘ or another button, a plain press keeps its place', () => {
  assert.equal(composeBarJumps('edit', { button: 0, ctrlKey: false, metaKey: false }), true)
  assert.equal(composeBarJumps('reply', { button: 0, ctrlKey: false, metaKey: false }), false)
  assert.equal(composeBarJumps('reply', { button: 0, ctrlKey: true, metaKey: false }), true)
  assert.equal(composeBarJumps('reply', { button: 0, ctrlKey: false, metaKey: true }), true)
  assert.equal(composeBarJumps('reply', { button: 2, ctrlKey: false, metaKey: false }), true)
  assert.equal(composeBarJumps('reply', { button: 1, ctrlKey: false, metaKey: false }), true)
  const compose = readFileSync('src/renderer/src/history/compose.tsx', 'utf8')
  assert.match(compose, /onJumpTo\?\(messageId: string\): void/)
  assert.match(compose, /onClick=\{event => \{ if \(composeBarJumps\('edit', event\)\) onJumpTo\?\.\(editing\.id\) \}\}/)
  assert.match(compose, /onClick=\{event => \{ if \(reply\.selection && composeBarJumps\('reply', event\)\) onJumpTo\?\.\(reply\.selection\.messageId\) \}\}/)
  assert.match(compose, /onContextMenu=\{event => \{ if \(reply\.selection\) \{ event\.preventDefault\(\); onJumpTo\?\.\(reply\.selection\.messageId\) \} \}\}/)
  const history = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(history, /onJumpTo=\{messageId => \{ void jumpToMessage\(messageId\) \}\}/)
})
