import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// P2 gaps-17 ★2 (reports/desktop/2026-12-06-p2-gaps-17.md, review 12-06 07:3x ⑤) @42f8a36d4: Saved Messages' info is its shared media —
// tdesktop's top bar opens the shared media section for one's own chat (history_view_top_bar_widget.cpp:851-866, sharedMediaInfo;
// data_peer.cpp:1622-1624 isSelf), titled «Saved Messages». Morse showed a person's card for it: «내 메모», «연락처에 없는 사용자»,
// the mute switch and «대화 종류».
test('G17B-1 the memo chat\'s info panel is its shared media, titled «저장한 메시지», with no way back to a card', () => {
  const panel = readFileSync('src/renderer/src/info/info-panel.tsx', 'utf8')
  assert.match(panel, /const saved = chatId === `memo_\$\{accountUid\}`, showMedia = media \|\| saved/)
  assert.match(panel, /const heading = saved \? tr\('저장한 메시지'\) : media \? tr\('공유된 미디어'\)/)
  assert.match(panel, /\{media && !saved && <button className="icon-button" aria-label=\{tr\('뒤로'\)\} onClick=\{\(\) => setMedia\(false\)\}>/)
  assert.match(panel, /\{showMedia && dialog \? <SharedMedia (?:key=\{`[^`]*`\} )?accountUid=\{accountUid\} chatId=\{dialog\.id\}(?: initialFilter=\{mediaFilter\})? \/> : <>/)
  assert.match(panel, /finish: \(\) => \{ if \(steps\.current\.media && !steps\.current\.saved\) setMedia\(false\); else controller\.setRight\(null\) \}/)
})
