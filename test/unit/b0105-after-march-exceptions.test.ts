// Carried from the line after March (tests of 2c6fc6b04).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'

// P2 gaps-29 (review 12-08 02:3x ②, reports/desktop/2026-12-08-p2-gaps-29.md): Settings › Privacy and Security as tdesktop
// has it — behaviour from file:line only, no code taken.

// ★1 tdesktop settings_privacy_security.cpp:742-756: the Blocked Users row says how many are blocked, or «None».

// ★2 (3월 다음 only — the per-type box is a 3월 screen) tdesktop settings_local_storage.cpp:1778-1804: after one kind of cache
// is cleared, the total is counted again. Here the row went blank (setCache(null)) and stayed so: the size is read only when
// «clearing» changes.

// (나) (3월 다음 — 1-07 has no exception rows) tdesktop edit_privacy_box.cpp:700-711 · :925-929: «항상 공개» shows only when the
// audience is not everybody, «항상 숨김» only when it is not nobody. Screen only (review 12-13 14:1x): the lists are saved as
// they are — what to keep is the three apps' data, a backlog line.

test('G29-3 an exception row shows only where it applies, and the row text counts only those', async () => {
  const tools = await import('../../src/shared/account-tools') as {
    privacyExceptionShown?(mode: string, which: string): boolean
    privacyRuleText(rule: { mode: string; alwaysShareWith: string[]; neverShareWith: string[] }): string
  }
  assert.equal(typeof tools.privacyExceptionShown, 'function', 'privacyExceptionShown')
  const shown = (mode: string) => ['always', 'never'].filter(which => tools.privacyExceptionShown!(mode, which))
  assert.deepEqual(shown('everybody'), ['never'])
  assert.deepEqual(shown('contacts'), ['always', 'never'])
  assert.deepEqual(shown('nobody'), ['always'])
  assert.equal(tools.privacyRuleText({ mode: 'everybody', alwaysShareWith: ['a', 'b'], neverShareWith: ['c'] }), '모두 (-1)')
  assert.equal(tools.privacyRuleText({ mode: 'nobody', alwaysShareWith: ['a'], neverShareWith: ['c', 'd'] }), '아무도 없음 (+1)')
  assert.equal(tools.privacyRuleText({ mode: 'contacts', alwaysShareWith: ['a'], neverShareWith: ['c'] }), '내 연락처 (-1, +1)')
  const boxes = readFileSync('src/renderer/src/settings/security-boxes.tsx', 'utf8')
  assert.match(boxes, /\(\['always', 'never'\] as PrivacyException\[\]\)\.filter\(which => privacyExceptionShown\(draft\.mode, which\)\)\.map\(which => \{/)
})
