import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// Backlog #554 (rejoin review 12-23 W4): only the menu's switch let go of the videos the account left had chosen for a channel
// post (ee69e0e8); a notification of another account (more of them since «모든 계정 알림») set the account straight, and
// the chosen files stayed open for the one that left. Every way the window goes to another account is now one function.
const main = readFileSync('src/main/index.ts', 'utf8')

test('#554 the window goes to another account in one way, which lets go of the account left\'s chosen post videos', () => {
  const at = main.indexOf('function windowToAccount(uid: string): void {'); assert.ok(at >= 0)
  const body = main.slice(at, main.indexOf('\n}\n', at))
  assert.match(body, /if \(left && left !== uid\) channelPostVideoInputs\.releaseAll\(left\)\n\s+accounts\.setActive\(uid\)/)
  assert.equal([...main.matchAll(/accounts\.setActive\(/g)].length, 1, 'no other way sets the account')
  assert.equal([...main.matchAll(/windowToAccount\(/g)].length, 2, 'the function and the switch, which the accounts list and a notification (main.tsx) both ask for')
  assert.match(readFileSync('src/renderer/src/main.tsx', 'utf8'), /pendingNotification = next\.pending\n\s+void window\.morse\.authentication\.switchAccount\(event\.accountUid\)/)
})
