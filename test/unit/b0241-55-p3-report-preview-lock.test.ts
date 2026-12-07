import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// Release security pass 12-01 P3 (checklist 11, review 21:2x ③): the «문제 보고» preview gave the account's Morse ID, the
// masked error lines and today's count while the app was locked — its send refused then (index.ts send-problem-report:
// `if (screenLocked) throw`), as every other read for the window does. Now the preview refuses the same way.
test('P-1 the problem report preview refuses while the screen is locked, as its send does', () => {
  const main = readFileSync('src/main/index.ts', 'utf8')
  assert.match(main, /handle\('problem-report-preview', async \(uid, includeAccount\) => \{\n(?:\s+\/\/[^\n]*\n)?\s+if \(screenLocked\) throw new Error\(tr\('화면 잠금을 해제한 뒤 다시 시도해 주세요\.'\)\)\n/)
})
