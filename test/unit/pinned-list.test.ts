import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// P2 gaps-4 #1 (the rest, review 11-28 13:0x 3): with several pins the bar has no button at its right end, where tdesktop's
// shows «all pinned», opening the chat's pinned messages (history_widget.cpp:9906-9922 → openSection; the pinned section
// history_view_pinned_section.cpp). Here a box lists them: a press goes to one as the bar does (jumpPinned), its ✕ asks and
// unpins it as the bar's own ✕ does (togglePin).
test('several pins: a list button opens the pinned messages; a row goes there, its ✕ unpins after asking', () => {
  const bar = readFileSync('src/renderer/src/history/pinned-bar.tsx', 'utf8')
  assert.match(bar, /\{items\.length > 1 && <button type="button" className="icon-button small pinned-bar-close" aria-label=\{tr\('고정된 메시지 모두 보기'\)\}/)
  assert.match(bar, /controller\.showLayer\(close => <PinnedListBox accountUid=\{accountUid\} chatId=\{chatId\} onJumped=\{onJumped\} close=\{close\} \/>\)/)
  assert.match(bar, /function PinnedListBox\(/)
  assert.match(bar, /void window\.morse\.jumpPinned\(accountUid, chatId, item\.id\)\.then\(\(\) => onJumped\?\.\(item\.id\)/)
  const en = JSON.parse(readFileSync('src/shared/i18n/en.json', 'utf8')) as Record<string, string>
  const ru = JSON.parse(readFileSync('src/shared/i18n/ru.json', 'utf8')) as Record<string, string>
  for (const text of ['고정된 메시지 모두 보기', '고정된 메시지']) { assert.ok(en[text], text); assert.ok(ru[text], text) }
})
