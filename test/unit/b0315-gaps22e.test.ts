import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// P2 gaps-22 #12 (reports/desktop/2026-12-06-p2-gaps-22.md) @42f8a36d4: saving a chat's auto-delete said nothing unless it failed. tdesktop
// says what is now — «New messages in this chat will be automatically deleted after {duration}.» or «Auto-delete is now disabled.»
// (ShowAutoDeleteToast, menu/menu_ttl_validator.cpp:30-46; lang.strings:2452 · :2454) — the same words its field timer shows.
test('G22E-1 a saved auto-delete says what is now; the field\'s timer uses the same words', () => {
  const box = readFileSync('src/renderer/src/boxes/auto-delete-box.tsx', 'utf8'), compose = readFileSync('src/renderer/src/history/compose.tsx', 'utf8')
  assert.match(box, /export function autoDeleteToast\(seconds: number\): void \{\n\s*const short = autoDeleteOptions\.find\(option => option\.seconds === seconds\)\?\.short\n\s*controller\.toast\(short \? tr\('이 대화의 새 메시지는 \{0\} 뒤 자동으로 삭제돼요\.', \[short\]\) : tr\('자동 삭제를 껐어요\.'\)\)/)
  assert.match(box, /if \(result === 'unconfirmed'\) controller\.toast\([^\n]*\n\s*else autoDeleteToast\(seconds\)/)
  assert.match(compose, /else autoDeleteToast\(dialog\.autoDeleteSeconds \?\? 0\)/)
  for (const locale of ['en', 'ru', 'ja']) assert.ok(JSON.parse(readFileSync(`src/shared/i18n/${locale}.json`, 'utf8'))['자동 삭제를 껐어요.'], locale)
})
