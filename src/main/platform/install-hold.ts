import { execFile, spawn } from 'node:child_process'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

// #506 ④ (user's Mac 12-21 20:04): opened by hand while its update was being installed, the app was found running at Squirrel's last
// look and the update was called off. tdesktop started over a ready update installs it instead of opening (sandbox.cpp:467-473); here
// Squirrel's own helper is already at it, so the app says so and goes, and the helper opens the new one when it is done.
// - Only on macOS (on Windows the same file only tells an update that was not installed), and only when this app asked for the installation a short while ago (a small file beside its data).
// - The new version never gives way: the helper that opened it may still be there.
// - Seen by that last look all the same (it lives a second or two), the update is called off and no one would open the app: what goes leaves
//   a small watcher behind, which opens it once the helper is gone and nothing runs (UpdCheck 12-22 00:39).
// - No helper at work, or one at it for five minutes: the app opens as always.
export const holdMs = 5 * 60 * 1000
interface Asked { from: string; at: number }
const fileIn = (userData: string): string => join(userData, 'installing-update.json')
export function noteInstallAsked(userData: string, version: string, now = Date.now()): void {
  try { writeFileSync(fileIn(userData), JSON.stringify({ from: version, at: now })) } catch { /* then a start in between opens as always */ }
}
export function installAsked(userData: string): Asked | null {
  try { const value = JSON.parse(readFileSync(fileIn(userData), 'utf8')) as Partial<Asked>; return typeof value?.from === 'string' && typeof value.at === 'number' ? { from: value.from, at: value.at } : null } catch { return null }
}
export function forgetInstallAsked(userData: string): void { try { rmSync(fileIn(userData), { force: true }) } catch { /* told apart by its time */ } }
export async function givesWayToInstall(asked: Asked | null, version: string, working: () => Promise<boolean>, now = Date.now()): Promise<boolean> {
  return asked !== null && asked.from === version && now >= asked.at && now - asked.at < holdMs && await working()
}
// #865: this version asked to be replaced, and is what opened: the update was not installed, and the person is told (nothing said so). On Windows the installer
// closes a version opened by hand while it works, so one opened within a minute of asking says nothing yet, and the file stays for the next start.
export function installFailed(asked: Asked | null, version: string, platform: NodeJS.Platform, now = Date.now()): boolean {
  return asked !== null && asked.from === version && now - asked.at >= (platform === 'win32' ? 60000 : 0)
}
// Squirrel's helper of this very bundle (Contents/Frameworks/Squirrel.framework/…/ShipIt), among this user's running programs.
export function helperOf(executable: string): string { return join(resolve(dirname(executable), '..'), 'Frameworks', 'Squirrel.framework') }
export function helperAtWork(executable: string): Promise<boolean> {
  return new Promise(done => execFile('/bin/ps', ['-xo', 'command='], { timeout: 2000, maxBuffer: 8 * 1024 * 1024 },
    (error, out) => done(!error && helperAmong(out, executable))))
}
// One place may be written two ways: macOS's /tmp and /var are /private/tmp and /private/var, and the helper names its bundle by the
// path it was handed (UpdCheck 12-22 05:18: the app was /private/tmp/…, its helper /tmp/…).
const plain = (path: string): string => path.replace(/^\/private(?=\/(?:tmp|var|etc)\/)/, '')
export function helperAmong(list: string, executable: string): boolean {
  const own = plain(helperOf(executable))
  return list.split('\n').some(line => plain(line).startsWith(own) && /\/ShipIt( |$)/.test(line))
}
// The watcher: waits for the helper to go (holdMs at most), gives the new version three seconds to be there, and opens the app if none is.
export function reopenAfterInstall(executable: string, { ps = '/bin/ps', open = '/usr/bin/open', step = 1, rounds = holdMs / 1000 } = {}): { command: string; args: string[] } {
  // By the beginning of the line: this shell's own line names both paths too.
  const among = (path: string): string => `"$3" -xo command= | sed -E 's#^/private/(tmp|var|etc)/#/\\1/#' | awk -v p="$(printf %s "${path}" | sed -E 's#^/private/(tmp|var|etc)/#/\\1/#')" 'index($0, p) == 1 { f = 1 } END { exit !f }'`
  const script = `n=0; while [ $n -lt ${rounds} ] && ${among('$2/')}; do n=$((n+1)); sleep ${step}; done; sleep ${3 * step}; ${among('$1')} || "$4" "\${1%/Contents/MacOS/*}"`
  return { command: '/bin/sh', args: ['-c', script, 'morse-reopen', executable, helperOf(executable), ps, open] }
}
export function leaveReopener(executable: string): void {
  const { command, args } = reopenAfterInstall(executable)
  try { spawn(command, args, { detached: true, stdio: 'ignore' }).unref() } catch { /* then it is opened by hand */ }
}
