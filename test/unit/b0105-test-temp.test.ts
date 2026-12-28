import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { test } from 'node:test'

// Review 12-25 08:11: 66 test files make folders in the machine's temporary folder and 18 of them never take them away —
// 708 of one kind held 288 MB. The runner gives each run a temporary folder of its own and removes it whole at the end.
test('what a run of the unit tests leaves in the temporary folder goes with the run, passed or failed', () => {
  const { inOwnTemp } = createRequire(join(process.cwd(), 'package.json'))('./scripts/test-temp.cjs') as { inOwnTemp<T>(run: (env: NodeJS.ProcessEnv) => T): T }
  const leave = (env: NodeJS.ProcessEnv): string => spawnSync(process.execPath, ['-e',
    "const { mkdtempSync, writeFileSync } = require('node:fs'), { join } = require('node:path'); const d = mkdtempSync(join(require('node:os').tmpdir(), 'morse-left-')); writeFileSync(join(d, 'x'), 'x'); process.stdout.write(d)"],
  { env, encoding: 'utf8' }).stdout
  let left = '', there = false
  assert.equal(inOwnTemp(env => { left = leave(env); there = existsSync(left); return 7 }), 7)
  assert.ok(left && there, 'the test found a folder to write in')
  assert.equal(existsSync(left), false, 'and it is gone after the run')
  assert.equal(existsSync(dirname(left)), false, 'with the folder the run was given')
  assert.notEqual(dirname(left), tmpdir(), 'not the shared one')
  let failed = ''
  assert.throws(() => inOwnTemp(env => { failed = leave(env); throw new Error('x') }), /x/)
  assert.equal(existsSync(failed), false, 'a run that fails cleans up too')
  assert.match(readFileSync('scripts/run-unit-tests.cjs', 'utf8'), /inOwnTemp\(env => spawnSync\(process\.execPath, \['--require', join\(__dirname, 'tests-stay-here\.cjs'\), '--test', '\.build-cache\/unit-tests\/\*\.test\.cjs'\], \{ cwd: root, stdio: 'inherit', env: \{ \.\.\.env, MORSE_TESTS_OUT: asked \} \}\)\)/)
})
