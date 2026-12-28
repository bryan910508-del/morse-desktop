// Carried from the line after March (fbfa92df M4).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'

// Decide-70 M4 (reports/desktop/2026-12-16-p2-gaps-70.md): a member removed leaves the list at once and no toast says so; a refusal
// (or an answer not known) brings the row back — tdesktop removes the row before the answer and says nothing on success
// (edit_participants_box.cpp:2278-2298 kickParticipant → removeRow, Api::ChatParticipants::kick).
test('D70-M4 a removed member leaves the list at once, no success toast; a refusal brings the row back', () => {
  const panel = readFileSync('src/renderer/src/info/info-panel.tsx', 'utf8')
  const remove = panel.slice(panel.indexOf('const removeMember = async'), panel.indexOf('const removable = '))
  assert.match(remove, /setRemoving\(previous => new Set\(previous\)\.add\(member\.uid\)\)\n\s+try \{/)
  assert.match(remove, /if \(result !== 'done'\) \{ back\(\); controller\.toast\(tr\('내보내기 결과를 아직 확인하지 못했습니다\. 잠시 후 멤버 목록을 확인해 주세요\.'\)\) \}/)
  assert.match(remove, /catch \(reason\) \{ back\(\); controller\.toast\(errorText\(reason, tr\('멤버를 내보내지 못했습니다\.'\)\), 'error'\) \}/)
  assert.doesNotMatch(remove, /님을 내보냈습니다/)
  // Rows still listed by the server stay hidden only while they are being removed; one gone from the list is forgotten.
  assert.match(panel, /const kept = new Set\(\[\.\.\.previous\]\.filter\(uid => memberRows\?\.some\(member => member\.uid === uid\)\)\)/)
  assert.match(panel, /const shown = sorted\.filter\(member => !removing\.has\(member\.uid\)\)/)
  assert.match(panel, /membersMatching\(shown, memberQuery\)\.map\(member =>/)
})
