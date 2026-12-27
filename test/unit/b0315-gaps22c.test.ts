import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// P2 gaps-22 ★13 (reports/desktop/2026-12-06-p2-gaps-22.md) @42f8a36d4: with auto-delete on, the chat itself showed nothing of it. tdesktop
// puts a timer by the field with the period («1d») — pressed, the auto-delete box for one who may change it, else a line saying
// when messages go (HistoryWidget::checkMessagesTTL, history/history_widget.cpp:9822-9837; TTLButton,
// history/view/controls/history_view_ttl_button.cpp:28-40; TTLValidator::showToast, menu/menu_ttl_validator.cpp:36-46).
test('G22C-1 a chat with auto-delete shows its period by the field; pressed, the box or the period', () => {
  const compose = readFileSync('src/renderer/src/history/compose.tsx', 'utf8')
  assert.match(compose, /const autoDeleteShort = dialog && !secret \? autoDeleteTinyText\(dialog\.autoDeleteSeconds\) : null/)
  assert.match(compose, /\{autoDeleteShort && dialog && <button type="button" className="icon-button compose-ttl" aria-label=\{tr\('자동 삭제'\)\} title=\{tr\('자동 삭제'\)\} onClick=\{\(\) => autoDeleteTimer\(accountUid, dialog\)\}>\{autoDeleteShort\}<\/button>\}/)
  // P2 gaps-22 #12: the words are the save's own (auto-delete-box.tsx autoDeleteToast).
  assert.match(compose, /if \(canChangeAutoDelete\(dialog, accountUid\)\) showChatAutoDeleteBox\(accountUid, dialog\)\n\s*else autoDeleteToast\(dialog\.autoDeleteSeconds \?\? 0\)/)
  assert.ok(compose.indexOf('compose-ttl') < compose.indexOf('compose-entities'), 'before the emoji button')
  for (const locale of ['en', 'ru', 'ja']) assert.ok(JSON.parse(readFileSync(`src/shared/i18n/${locale}.json`, 'utf8'))['이 대화의 새 메시지는 {0} 뒤 자동으로 삭제돼요.'], locale)
})
