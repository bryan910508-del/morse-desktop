import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import * as lockModule from '../../src/main/platform/app-lock'

// Release security pass 12-01 P3 (checklist 11, review 21:2x ③): AppLock.check looked at the wait before the slow hash and
// did not take one try at a time, so tries sent together all passed the look and were all judged — the fifth's wait did
// not hold the sixth. Now tries wait their turn and each sees what the one before left.
test('T-1 six wrong passcodes sent at once: five are judged, the sixth waits', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'morse-one-'))
  try {
    const lock = new lockModule.AppLock(dir)
    await lock.create('1234', false); lock.lock()
    const results = await Promise.all(Array.from({ length: 6 }, () => lock.unlock('0000')))
    assert.deepEqual(results, ['wrong', 'wrong', 'wrong', 'wrong', 'wrong', 'flood'])
    assert.equal(await lock.unlock('1234'), 'flood', 'the right one waits too')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
