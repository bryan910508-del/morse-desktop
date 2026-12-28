import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'

// Review 12-07 14:4x (gaps-26 관찰, decided): the unknown sender bar's «차단» box has «스팸으로 신고» off at first — a report
// goes only when the person turns it on. tdesktop shows that tick only where the server marked the chat a spam candidate
// (T/window/window_peer_menu.cpp:2729-2731 · :2746-2751, cited only); Morse has no such signal, so it starts off.
test('SD-1 «스팸으로 신고» starts off; «이 대화 삭제» stays on', () => {
  const bar = readFileSync('src/renderer/src/history/peer-bar.tsx', 'utf8')
  assert.match(bar, /const \[report, setReport\] = useState\(false\), \[remove, setRemove\] = useState\(true\)/)
  assert.match(bar, /const reporting = report \? refused\(window\.morse\.report\([^\n]* : null\n/)
})
