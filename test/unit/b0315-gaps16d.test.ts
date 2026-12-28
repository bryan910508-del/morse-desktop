import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// P2 gaps-16 #7 (reports/desktop/2026-12-06-p2-gaps-16.md, overnight) @42f8a36d4: a file's name cut short in its bubble shows whole under
// the pointer (history_view_document.cpp:1064 · :1347 · :2022-2052, the name's tooltip) — the file being received and the one going up.
test('G16D-1 both file rows carry the whole name as their tooltip', () => {
  const message = readFileSync('src/renderer/src/history/message.tsx', 'utf8')
  assert.equal([...message.matchAll(/<span className="file-message-text">(?:<strong className="ellipsis" title=\{part\.name\}>\{part\.name\}<\/strong>|<FileName name=\{part\.name\} \/>)/g)].length, 2)
})
