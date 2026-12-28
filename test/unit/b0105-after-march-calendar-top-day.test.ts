// Carried from the line after March (tests of b4d8499c8).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'

// P2 gaps-64 = gaps-50 C1 (review «tdesktop 꼴»): the calendar opened from the search bar always started on today. tdesktop
// starts it on the day of the topmost message on screen (window_session_controller.cpp:2870-2891 · :2934-2938). The open
// history hands its top day to the search bar through history/top-date.ts.
test('G64-50-C1 the search bar\'s calendar opens on the day of the topmost message on screen', async () => {
  const { existsSync } = await import('node:fs')
  assert.ok(existsSync('src/renderer/src/history/top-date.ts'), 'top-date module')
  const module = readFileSync('src/renderer/src/history/top-date.ts', 'utf8')
  assert.match(module, /export function provideTopDate\(accountUid: string, chatId: string, read: \(\) => number \| null\): \(\) => void/)
  assert.match(module, /export function topDate\(accountUid: string, chatId: string\): number \| null/)
  assert.match(readFileSync('src/renderer/src/history/chat-search.tsx', 'utf8'), /dateJump=\{\(\) => showDateJumpBox\(accountUid, chatId, topDate\(accountUid, chatId\) \?\? Date\.now\(\)\)\}/)
  const history = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(history, /useEffect\(\(\) => provideTopDate\(accountUid, chatId, \(\) => readTop\.current\(\)\), \[accountUid, chatId\]\)/)
})
