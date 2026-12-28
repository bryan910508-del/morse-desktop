// A run of the unit tests gets a temporary folder of its own, removed whole when the run is over: tests make folders with
// mkdtemp and not every one takes its own away (review 12-25: 708 of one kind, 288 MB). The name is short because a test's
// socket path has 104 characters at most on macOS.
const { mkdtempSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')

function inOwnTemp(run) {
  const own = mkdtempSync(join(tmpdir(), 'mt-'))
  try { return run({ ...process.env, TMPDIR: own, TEMP: own, TMP: own }) }
  finally {
    // A file Windows still holds is left where it is; the run's own result stands.
    try { rmSync(own, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) } catch (error) { console.error(`${own}: ${error.code ?? error}`) }
  }
}
module.exports = { inOwnTemp }
