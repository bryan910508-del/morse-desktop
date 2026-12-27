import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// P2 gaps-22 ★9 (reports/desktop/2026-12-06-p2-gaps-22.md) @42f8a36d4: the «대화 기록 삭제» box had no way to auto-delete instead. tdesktop's
// clear box, for one who may change it, links «Enable Auto-Delete» / «Edit Auto-Delete Settings» to that box
// (DeleteMessagesBox, boxes/delete_messages_box.cpp:246-262; lang.strings:6019-6020). Who may: the chat menu's own rule.
test('G22B-1 the clear-history box links the chat\'s auto-delete, by the menu\'s rule', () => {
  const box = readFileSync('src/renderer/src/dialogs/clear-history-box.tsx', 'utf8')
  assert.match(box, /export function showClearHistoryBox\(accountUid: string, dialog: DialogSummary\): void \{/)
  assert.match(box, /const autoDelete = dialog\.kind !== 'secret' && canChangeAutoDelete\(dialog, accountUid\)/)
  assert.match(box, /\{autoDelete && <button type="button" className="link-button box-link" onClick=\{\(\) => \{ close\(\); showChatAutoDeleteBox\(accountUid, dialog\) \}\}>\{dialog\.autoDeleteSeconds \? tr\('자동 삭제 설정 바꾸기'\) : tr\('자동 삭제 켜기'\)\}<\/button>\}/)
  for (const locale of ['en', 'ru', 'ja']) {
    const words = JSON.parse(readFileSync(`src/shared/i18n/${locale}.json`, 'utf8'))
    assert.ok(words['자동 삭제 설정 바꾸기'] && words['자동 삭제 켜기'], locale)
  }
})
