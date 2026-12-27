import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// Bundle 0315 security pass P3 (reports/desktop/2026-12-03-0315-bundle-security.md; #163): automatic file downloads went
// on under the screen lock — the ones running were not stopped and the queue (24) kept starting, and a queued file was
// not asked again whether the setting still allowed it. Now the lock stops them all (stopAutomatic) and a queued file
// starts only if the setting (which says no while locked) still allows it.
test('L-1 the lock stops the automatic downloads; a queued one asks the setting again', () => {
  const files = readFileSync('src/main/media/opened-files.ts', 'utf8')
  assert.match(files, /stopAutomatic\(\): void \{/)
  assert.match(files, /for \(const loading of this\.loading\.values\(\)\) if \(loading\.automatic\) loading\.abort\.abort\(\)/)
  assert.match(files, /this\.automaticQueue\.length = 0/)
  assert.match(files, /if \(this\.automatic\(item\.chatId, resource\) === null\) continue/)
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /if \(locked\) this\.files\.stopAutomatic\(\)/)
})
