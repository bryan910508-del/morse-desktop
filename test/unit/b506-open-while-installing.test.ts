import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, writeFileSync } from 'node:fs'
import { forgetInstallAsked, givesWayToInstall, helperAmong, reopenAfterInstall, holdMs, installAsked, noteInstallAsked } from '../../src/main/platform/install-hold'

// #506 ④: the user opened Morse while its update was being installed, and Squirrel, finding it running, called the update off.
// Squirrel's helper, its paths and the line that opens the app again (/bin/sh) are the Mac's alone: main/index.ts notes an installation on macOS only.
const macOnly = { skip: process.platform === 'win32' }
test('#506 ④-1: the old version opened during its installation gives way; the new one, a late one and one with no helper open', async () => {
  const at = 1_000_000, asked = { from: '0.241.62', at }, yes = async () => true, no = async () => false
  assert.equal(await givesWayToInstall(asked, '0.241.62', yes, at + 5000), true)
  assert.equal(await givesWayToInstall(asked, '0.241.63', yes, at + 5000), false, 'the new version, its helper still there')
  assert.equal(await givesWayToInstall(asked, '0.241.62', no, at + 5000), false, 'nothing is installing')
  assert.equal(await givesWayToInstall(asked, '0.241.62', yes, at + holdMs), false, 'stuck for five minutes')
  assert.equal(await givesWayToInstall(asked, '0.241.62', yes, at - 1), false, 'a clock put back')
  let looked = 0; await givesWayToInstall(null, '0.241.62', async () => { looked++; return true }); assert.equal(looked, 0, 'an ordinary start looks at no program')
})

test('#506 ④-2: only this app\'s own helper counts', macOnly, () => {
  const app = '/Applications/Morse.app/Contents/MacOS/Morse', line = (bundle: string): string => `${bundle}/Contents/Frameworks/Squirrel.framework/Resources/ShipIt com.x.ShipIt /a/ShipItState.plist`
  assert.equal(helperAmong(`/sbin/launchd\n${line('/Applications/Morse.app')}\n`, app), true)
  assert.equal(helperAmong(`${line('/Applications/Other.app')}\n${app}\n`, app), false)
  // UpdCheck 12-22 05:18: the app as /private/tmp/…, its helper as /tmp/… — the same bundle.
  assert.equal(helperAmong(`${line('/tmp/x/A.app')}\n`, '/private/tmp/x/A.app/Contents/MacOS/A'), true)
  assert.equal(helperAmong(`${line('/private/tmp/x/A.app')}\n`, '/tmp/x/A.app/Contents/MacOS/A'), true)
})

test('#506 ④-3: what was asked is kept beside the data, and a broken note is none', () => {
  const dir = mkdtempSync(join(tmpdir(), 'morse-hold-'))
  try {
    assert.equal(installAsked(dir), null); noteInstallAsked(dir, '1.2.3', 7); assert.deepEqual(installAsked(dir), { from: '1.2.3', at: 7 })
    forgetInstallAsked(dir); assert.equal(installAsked(dir), null)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('#506 ④-4: asked just before the updater quits, looked at before anything of the app is opened, and said on the way out', () => {
  const main = readFileSync('src/main/index.ts', 'utf8')
  assert.match(main, /if \(appUpdates\.requested\) \{ if \(process\.platform === 'darwin'\) noteInstallAsked\(app\.getPath\('userData'\), app\.getVersion\(\)\); appUpdates\.install\(\) \} else app\.quit\(\)/)
  const ready = main.slice(main.indexOf('void app.whenReady().then'))
  assert.ok(ready.indexOf('givesWayToInstall(') > 0 && ready.indexOf('givesWayToInstall(') < ready.indexOf('new SettingsStore('))
  assert.match(ready, /sayInstalling\(\)[\s\S]{0,200}app\.exit\(0\); return/)
})

// UpdCheck 12-22 00:39: the start that gave way was itself seen by Squirrel's last look, the update was called off, and nobody opened the app.
test('#506 ④-5: what gives way leaves someone to open the app when the installation is over and nothing runs', macOnly, () => {
  const dir = mkdtempSync(join(tmpdir(), 'morse hold-')), opened = join(dir, 'opened'), open = join(dir, 'open'), exe = join(dir, 'App X.app/Contents/MacOS/App X')
  try {
    writeFileSync(open, `#!/bin/sh\nprintf '%s' "$*" > '${opened}'\n`); chmodSync(open, 0o755)
    const run = (list: string): void => { const ps = join(dir, 'ps'); writeFileSync(ps, ''); chmodSync(ps, 0o755)
      const { command, args } = reopenAfterInstall(exe, { ps, open, step: 0, rounds: 3 })
      // Its own line is among the programs too, and names both paths.
      writeFileSync(ps, `#!/bin/sh\ncat <<'L'\n${list}\n${command} ${args.join(' ')}\nL\n`); execFileSync(command, args) }
    run(`${exe} --args`); assert.equal(existsSync(opened), false, 'it runs already: the new version, opened by the helper')
    if (exe.startsWith('/private/')) { run(`${exe.slice(8)} --args`); assert.equal(existsSync(opened), false, 'named the other way') }
    run('/sbin/launchd'); assert.equal(readFileSync(opened, 'utf8'), join(dir, 'App X.app'), 'called off: opened again'); rmSync(opened)
    run(`${join(dir, 'App X.app')}/Contents/Frameworks/Squirrel.framework/Resources/ShipIt x`); assert.equal(existsSync(opened), true, 'a helper that never ends does not keep it closed')
  } finally { rmSync(dir, { recursive: true, force: true }) }
  const main = readFileSync('src/main/index.ts', 'utf8')
  assert.match(main, /leaveReopener\(app\.getPath\('exe'\)\); await sayInstalling\(\); app\.exit\(0\)/)
})
