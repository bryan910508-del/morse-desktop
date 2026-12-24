import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// P2 gaps-36 (reports/desktop/2026-12-14-p2-gaps-36.md) @ tdesktop 7.2.8.

// #4: a reply's quote asked main every time, even with the original in the history on screen — so while the socket came back
// (the server ends it every 2-3 minutes) the press gave «대화를 다시 선택해 주세요.» and the window was swapped for one around
// the original. tdesktop scrolls to a message it holds at once (history_widget.cpp:3259 isReadyFor · :3290-3305) and asks only
// for one it does not have.
test('G36-4 a reply whose original is on screen goes there without asking: centred, marked, the way back kept', () => {
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  const start = widget.indexOf('const jumpReply = useCallback('), body = widget.slice(start, start + 1400)
  assert.match(body, /const target = message\.replyToId/)
  assert.match(body, /if \(target && entriesRef\.current\.some\(entry => entry\.key === target\)\) \{\s*replyReturns\.current\.push\(message\.id, target\); setReturnId\(replyReturns\.current\.current\(\)\)\s*jumpedToPin\(target\)\s*return\s*\}/)
  assert.ok(body.indexOf('entriesRef.current.some') < body.indexOf('window.morse.jumpReply('), 'asked only when not on screen')
})
