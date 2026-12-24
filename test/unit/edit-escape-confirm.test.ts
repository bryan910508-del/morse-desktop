import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as draft from '../../src/shared/forward-draft'

// P2 gaps 11-27 #9 (review 14:4x — Telegram's form): Esc while a message is being edited asks «수정을 취소할까요?» when
// the words were changed, as tdesktop's HistoryWidget::escape does (history_widget.cpp:11028-11041: EditTextChanged →
// MakeConfirmBox lng_cancel_edit_post_sure «Cancel editing?», «Yes» / «No»), and cancels at once when they were not. The
// comparison is the one sending makes (message_field.cpp:404-424 PrepareForSending; compose.tsx: the text trimmed).
// The bar's ✕ cancels without asking, as tdesktop's cancelFieldAreaState → cancelEdit does (:10826-10827).

test('the edit changed: not when the words are the same once trimmed', () => {
  const changed = (draft as Record<string, unknown>).editTextChanged as ((original: string, updated: string) => boolean) | undefined
  assert.equal(typeof changed, 'function', 'forward-draft.ts editTextChanged')
  assert.equal(changed!('안녕', '안녕'), false)
  assert.equal(changed!('안녕', '  안녕\n'), false, 'only the spaces around it')
  assert.equal(changed!('안녕', '안녕하세요'), true)
  assert.equal(changed!('안녕', ''), true, 'everything taken out')
})

test('Esc asks before it throws the changes away, and cancels only the edit it asked about; the bar\'s ✕ does not ask', () => {
  const compose = readFileSync('src/renderer/src/history/compose.tsx', 'utf8')
  assert.match(compose, /if \(editing\) \{ if \(editTextChanged\(editing\.text, editText\)\) void confirmCancelEdit\(editing\.id\); else onCancelEdit\(\); return true \}/)
  assert.match(compose, /async function confirmCancelEdit\(id: string\): Promise<void> \{\n\s+if \(await confirmBox\(\{ text: tr\('수정을 취소할까요\?'\), confirm: tr\('예'\), cancel: tr\('아니요'\) \}\) && editingRef\.current\?\.id === id\) onCancelEdit\(\)\n\s+\}/)
  assert.match(compose, /aria-label=\{tr\('수정 취소'\)\} onClick=\{onCancelEdit\}/, 'the ✕ as it was')
  for (const file of ['src/shared/i18n/en.json', 'src/shared/i18n/ru.json']) {
    const words = JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>
    for (const key of ['수정을 취소할까요?', '예', '아니요']) assert.ok(words[key], `${file}: ${key}`)
  }
})
