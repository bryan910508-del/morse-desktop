import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { SquirrelWait, squirrelTries, squirrelWaitMs } from '../../src/main/platform/squirrel-wait'

// #506 (review of 0.241.62): Squirrel saying nothing after the archive is here left «내려받는 중 100 %» standing until the app was opened again.
test('#506: silence after the archive asks again a few times and then leaves it to the periodic check; a word in time asks nothing', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const asked: boolean[] = [], wait = new SquirrelWait(again => { asked.push(again); if (again) wait.archiveHere() })
  wait.archiveHere(); t.mock.timers.tick(squirrelWaitMs - 1); assert.deepEqual(asked, [])
  wait.heard(); t.mock.timers.tick(squirrelWaitMs * 3); assert.deepEqual(asked, [], 'ready or an error came')
  wait.archiveHere(); for (let i = 0; i < 10; i++) t.mock.timers.tick(squirrelWaitMs)
  assert.deepEqual(asked, [...Array(squirrelTries - 1).fill(true), false])
  wait.heard(); wait.archiveHere(); t.mock.timers.tick(squirrelWaitMs); assert.equal(asked.at(-1), true, 'once heard, from the start')
})

test('#506: the updater waits so on macOS, its silence is an error that a check may follow, and a late word still offers the update', () => {
  const updates = readFileSync('src/main/platform/app-updates.ts', 'utf8')
  assert.match(updates, /new SquirrelWait\(again => \{ if \(this\.value\.status !== 'downloading'\) return; this\.set\(\{ status: 'error', progress: 0 \}\); if \(again\) this\.check\(\); else this\.schedule\(\) \}\)/)
  assert.match(updates, /if \(mac\) this\.squirrel\.archiveHere\(\)/)
  assert.match(updates, /autoUpdater\.on\('update-downloaded', \(\) => \{ this\.squirrel\.heard\(\); this\.set\(\{ status: 'ready', progress: 1 \}\) \}\)/)
  assert.match(updates, /autoUpdater\.on\('error', \(\) => \{ this\.squirrel\.heard\(\);/)
})
