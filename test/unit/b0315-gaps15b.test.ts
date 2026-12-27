import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// P2 gaps-15 ★8 (reports/desktop/2026-12-06-p2-gaps-15.md, review 12-06 04:4x) @42f8a36d4: the pinned list ends with «unpin all» —
// asked once («Do you want to unpin all messages?»), then every pin goes (history_view_pinned_section.cpp:219-226 · :509-513 →
// Window::UnpinAllMessages, window_peer_menu.cpp:4233-4270). Here only the pins this account may take away (its own, or all where it
// pins for everyone, as each row's ✕); none of those, no button.
test('G15B-1 the pinned list\'s «모두 고정 해제»: asked once, each pin this account may take away', () => {
  const bar = readFileSync('src/renderer/src/history/pinned-bar.tsx', 'utf8')
  assert.match(bar, /const unpinnable = items\.filter\(item => item\.forMe \|\| canPinAll\)/)
  assert.match(bar, /if \(!await confirmBox\(\{ title: tr\('모두 고정 해제'\), text: tr\('고정된 메시지를 모두 해제할까요\?'\), confirm: tr\('모두 고정 해제'\) \}\)\) return/)
  assert.match(bar, /for \(const item of unpinnable\) await togglePin\(accountUid, chatId, item\.id, pinned, canPinAll\)/)
  assert.match(bar, /\{unpinnable\.length > 0 && <button className="button flat" onClick=\{\(\) => \{ void unpinAll\(\) \}\}>\{tr\('모두 고정 해제'\)\}<\/button>\}/)
  for (const file of ['en', 'ru', 'ja']) {
    const table = JSON.parse(readFileSync(`src/shared/i18n/${file}.json`, 'utf8')) as Record<string, string>
    for (const key of ['모두 고정 해제', '고정된 메시지를 모두 해제할까요?']) assert.ok(table[key], `${file}: ${key}`)
  }
})
