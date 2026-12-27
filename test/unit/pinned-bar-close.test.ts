import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// P2 gaps-4 #1 (review 11-28 13:0x 3): the pinned bar is one jump button, where tdesktop's bar has a button at its right end
// — with one pin a ✕ that unpins it (history_widget.cpp:9906-9922, hidePinnedMessage :10656-10672), asking first
// (ToggleMessagePinned, window_peer_menu.cpp:4106-4124 «Unpin this message?»); with several, «all pinned» (a list of its own,
// not this change). The unpin is the message menu's own (pinned-bar.tsx togglePin: for me and for everyone, as pinned).

test('one pin: a ✕ beside the bar asks, then unpins it as the menu does; several: none', () => {
  const bar = readFileSync('src/renderer/src/history/pinned-bar.tsx', 'utf8')
  // #100 (pin-permission.test.ts): without the right to unpin for everyone the same ✕ hides the pin here only.
  assert.match(bar, /\{items\.length === 1 && <button type="button" className="icon-button small pinned-bar-close" aria-label=\{hideHere \? tr\('고정 메시지 숨기기'\) : tr\('고정 해제'\)\}/)
  assert.match(bar, /if \(!await confirmBox\(\{ title: tr\('고정 해제'\), text: unpinQuestion\(target\.forAll && canPinAll\), confirm: tr\('고정 해제'\) \}\)\) return/)
  assert.match(bar, /await togglePin\(accountUid, chatId, target\.id, pinned, canPinAll\)/)
  // The jump stays the bar's own press.
  assert.match(bar, /<button type="button" className="pinned-bar" onClick=\{open\} aria-label=\{tr\('고정된 메시지로 이동'\)\}>/)
  const en = JSON.parse(readFileSync('src/shared/i18n/en.json', 'utf8')) as Record<string, string>
  const ru = JSON.parse(readFileSync('src/shared/i18n/ru.json', 'utf8')) as Record<string, string>
  assert.ok(en['이 메시지의 고정을 해제할까요?'] && ru['이 메시지의 고정을 해제할까요?'])
})
