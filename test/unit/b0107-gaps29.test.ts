import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'

// P2 gaps-29 (review 12-08 02:3x ②, reports/desktop/2026-12-08-p2-gaps-29.md): Settings › Privacy and Security as tdesktop
// has it — behaviour from file:line only, no code taken.

// ★1 tdesktop settings_privacy_security.cpp:742-756: the Blocked Users row says how many are blocked, or «None».
test('G29-1 the blocked users row says how many are blocked, or none', async () => {
  const tools = await import('../../src/shared/account-tools') as { blockedRowDetail?(count: number | null): string }
  assert.equal(typeof tools.blockedRowDetail, 'function', 'blockedRowDetail')
  assert.equal(tools.blockedRowDetail!(3), '3명')
  assert.equal(tools.blockedRowDetail!(0), '없음')
  assert.equal(tools.blockedRowDetail!(null), '차단 목록 보기와 해제', 'before the list is read, the old words')
  const settings = readFileSync('src/renderer/src/settings/settings-box.tsx', 'utf8')
  assert.match(settings, /label=\{tr\('차단한 사용자'\)\} detail=\{blockedRowDetail\(blocked\?\.length \?\? null\)\}/)
  assert.match(settings, /const blocked = useBlockedUids\(accountUid\)/)
})
