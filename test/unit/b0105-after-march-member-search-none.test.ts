// Carried from the line after March (tests of 26b5f16b).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'

// P2 gaps-66 I1 (reports/desktop/2026-12-15-p2-gaps-66.md): a member search with no match left the list blank. tdesktop's
// members list says there is nothing (edit_participants_box.cpp:1512, the controller info_profile_members_controllers.cpp:543 uses).
test('G66-I1 a member search with no match says so', () => {
  const panel = readFileSync('src/renderer/src/info/info-panel.tsx', 'utf8')
  assert.match(panel, /<\/button>\}?(?:<\/div>)?\)\}<\/div>\n(?:\s*\{\/\*[^\n]*\*\/\}\n)?\s*\{memberQuery\.trim\(\) && !membersMatching\((?:sorted|shown), memberQuery\)\.length && <p className="info-members-empty">\{tr\('검색 결과가 없습니다\.'\)\}<\/p>\}/)
})
