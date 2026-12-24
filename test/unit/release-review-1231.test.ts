import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { forwardPreviewRoom } from '../../src/shared/forward-draft'
import { identifier } from '../../src/shared/validation'

// Review 11-22 20:4x (reports/desktop/2026-11-22-release-review-1231.md R1 · R2): the forward options box's preview
// (tdesktop EditDraftOptions, history_view_draft_options.cpp). Its rows are new local items there (PreviewWrap, :285-302
// addNewLocalMessage), so nothing of the source chat — a translation shown by hand — carries over, and the preview is a
// row of the box, which scrolls (:1136-1142 addRow · scrollByDraggingDelta).
const box = readFileSync('src/renderer/src/boxes/forward-options-box.tsx', 'utf8')
const css = readFileSync('src/renderer/src/styles/history.css', 'utf8')

test('R1: the preview reads no translation of the source chat — its rows are keyed in a room of their own', () => {
  const room = forwardPreviewRoom('chat_A')
  assert.notEqual(room, 'chat_A')
  assert.throws(() => identifier(room), 'no real chat or inquiry room can have that id')
  assert.notEqual(forwardPreviewRoom('chat_A'), forwardPreviewRoom('chat_B'))
  assert.match(box, /<MessageView key=\{message\.id\}(?:(?!\/>)[\s\S])*translationRoom=\{forwardPreviewRoom\(draft\.sourceChatId\)\}/, 'the rows ask the preview room')
  assert.match(box, /autoTranslate=\{false\}/)
})

test('R2: a long preview scrolls — only its rows take no press and read nothing', () => {
  const rule = css.match(/\.forward-options-preview \{[^}]*\}/)?.[0] ?? ''
  assert.match(rule, /overflow-y: auto/)
  assert.doesNotMatch(rule, /pointer-events: none/, 'the scroller itself takes the wheel')
  assert.match(box, /<div className="forward-options-preview" ref=\{host\}>\s*<div className="forward-options-rows" inert>/, 'inert inside the scroller, not on it')
  assert.match(css, /\.forward-options-rows \{[^}]*pointer-events: none/)
})
