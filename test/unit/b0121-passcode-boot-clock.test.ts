import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import * as lockModule from '../../src/main/platform/app-lock'

// Release security pass 12-01 (review 20:3x, 1-21 with the steady clock): the wait after a fifth wrong passcode survived a
// restart as a wall-clock time (nextTryAt), so quitting, setting the system clock past it and starting again ended it
// (app-lock.ts load: Math.max(0, nextTryAt - Date.now())). Now a restart counts what is left on the machine's own clock since
// it started (os.uptime — not the wall clock, not settable), as iOS counts it from the boot (fa73074c); after a restart of
// the machine, the time since that start is all that is known to have passed. Never shorter than what really is left.
const AppLock = lockModule.AppLock as unknown as new (directory: string, bootClock?: () => number) => InstanceType<typeof lockModule.AppLock>
async function waiting(boot: { now: number }) {
  const dir = mkdtempSync(join(tmpdir(), 'morse-boot-'))
  const first = new AppLock(dir, () => boot.now)
  await first.create('1234', false); first.lock()
  for (let index = 0; index < 5; index++) assert.equal(await first.unlock('0000'), 'wrong')
  assert.equal(await first.unlock('1234'), 'flood', 'a minute to wait')
  return dir
}

test('U-1 quitting, setting the clock two hours on and starting again does not end the wait', async () => {
  const realNow = Date.now, boot = { now: 5_000_000 }
  const dir = await waiting(boot)
  try {
    Date.now = () => realNow() + 2 * 3_600_000; boot.now += 1_000
    const again = new AppLock(dir, () => boot.now)
    await again.load()
    assert.equal(await again.unlock('1234'), 'flood')
  } finally { Date.now = realNow; rmSync(dir, { recursive: true, force: true }) }
})

test('U-2 a minute on the machine\'s clock ends it, whatever the wall clock says', async () => {
  const realNow = Date.now, boot = { now: 5_000_000 }
  const dir = await waiting(boot)
  try {
    Date.now = () => realNow() - 24 * 3_600_000; boot.now += 61_000
    const again = new AppLock(dir, () => boot.now)
    await again.load()
    assert.equal(await again.unlock('1234'), 'correct')
  } finally { Date.now = realNow; rmSync(dir, { recursive: true, force: true }) }
})

test('U-3 after the machine restarted (its clock began again) only the time since then counts', async () => {
  const realNow = Date.now, boot = { now: 5_000_000 }
  const dir = await waiting(boot)
  try {
    Date.now = () => realNow() + 2 * 3_600_000; boot.now = 10_000
    const again = new AppLock(dir, () => boot.now)
    await again.load()
    assert.equal(await again.unlock('1234'), 'flood', '10 s since the restart: at most 50 s more')
  } finally { Date.now = realNow; rmSync(dir, { recursive: true, force: true }) }
})
