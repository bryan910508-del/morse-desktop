import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import * as lockModule from '../../src/main/platform/app-lock'

// Review 12-01 12:3x (security/findings-log.md app #4, checklist line 11 «not undone by a restart or a clock change»): the
// wait after the fifth wrong passcode was measured on the wall clock (app-lock.ts canTry: Date.now() >= nextTryAt), so
// setting the system clock forward while the app runs ended it. tdesktop measures it on a steady clock in the run
// (passcodeCanTry: crl::now() - cPasscodeLastTry(), settings.h:112-123 @42f8a36d4; passcode_box.cpp:779-783). The wall
// time is kept only for a restart, which load bounds by the longest wait (an hour).
test('S-1 a clock moved forward in the run does not end the wait; the steady time passing does', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'morse-lock-'))
  const realNow = Date.now, realSteady = performance.now.bind(performance)
  let steadyAhead = 0
  performance.now = () => realSteady() + steadyAhead
  try {
    const lock = new lockModule.AppLock(dir)
    await lock.create('1234', false); lock.lock()
    for (let index = 0; index < 5; index++) assert.equal(await lock.unlock('0000'), 'wrong', `try ${index + 1}`)
    assert.equal(await lock.unlock('1234'), 'flood', 'a minute to wait')
    Date.now = () => realNow() + 2 * 3_600_000
    assert.equal(await lock.unlock('1234'), 'flood', 'the clock set two hours on: still waiting')
    steadyAhead = 61_000
    assert.equal(await lock.unlock('1234'), 'correct', 'a minute passed')
  } finally { Date.now = realNow; performance.now = realSteady; rmSync(dir, { recursive: true, force: true }) }
})

test('S-2 a clock moved back in the run does not lengthen the wait past its minute', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'morse-lock-'))
  const realNow = Date.now, realSteady = performance.now.bind(performance)
  let steadyAhead = 0
  performance.now = () => realSteady() + steadyAhead
  try {
    const lock = new lockModule.AppLock(dir)
    await lock.create('1234', false); lock.lock()
    for (let index = 0; index < 5; index++) await lock.unlock('0000')
    Date.now = () => realNow() - 24 * 3_600_000
    steadyAhead = 61_000
    assert.equal(await lock.unlock('1234'), 'correct')
  } finally { Date.now = realNow; performance.now = realSteady; rmSync(dir, { recursive: true, force: true }) }
})

// #663 (review 12-24): five wrong tries, the lock taken off, a new passcode — the wait of the old one still refused the new.
test('#663 a new passcode does not wait for the wrong tries of the one taken away', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'morse-lock-'))
  try {
    const lock = new lockModule.AppLock(dir)
    await lock.create('1234', false); lock.lock()
    for (let index = 0; index < 5; index++) await lock.unlock('0000')
    assert.equal(await lock.unlock('1234'), 'flood')
    await lock.remove(); await lock.create('5678', false); lock.lock()
    assert.equal(await lock.unlock('5678'), 'correct')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
