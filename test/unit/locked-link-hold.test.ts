import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as hold from '../../src/main/platform/scheme-link-hold'

// Review 11:4x (reports/desktop/2026-11-14-ios-night-fixes-pair.md, B2 · B3 observation): a morse:// or talky:// link that
// came while the app's local passcode lock was up was taken by the window at once and opened behind the lock — the room
// or profile was there when it was unlocked. tdesktop keeps a start link while the passcode lock is up and opens it once
// unlocked (core/application.cpp:1221-1257 checkStartUrls: only when !passcodeLocked(); the rest stays in cStartUrls).
// Now main hands out no link while locked — it stays held, a newer one still replacing it — and the window takes it once
// the lock goes. Before sign-in it is as before: taken once an account is open.
type Take = (held: string | null, locked: boolean) => { taken: string | null; held: string | null }

test('a held link is not handed out while the app is locked, and is once unlocked', () => {
  const take = (hold as unknown as { takeHeldLink?: Take }).takeHeldLink
  assert.equal(typeof take, 'function', 'one rule hands the held link out')
  assert.deepEqual(take!('morse://u/a', true), { taken: null, held: 'morse://u/a' }, 'locked: kept')
  assert.deepEqual(take!('morse://u/a', false), { taken: 'morse://u/a', held: null }, 'unlocked: handed out once')
  assert.deepEqual(take!(null, false), { taken: null, held: null })
  const main = readFileSync('src/main/index.ts', 'utf8')
  assert.match(main, /handle\('take-open-link', \(\) => \{ const next = takeHeldLink\(pendingSchemeLink, Boolean\(appLock\?\.locked\)\); pendingSchemeLink = next\.held; return next\.taken \}\)/)
})

test('the window takes the held link when an account is open and the lock is not up — again when the lock goes', () => {
  const window = readFileSync('src/renderer/src/main.tsx', 'utf8')
  assert.match(window, /const locked = useDesktop\(snapshot => snapshot\?\.appLock\.locked \?\? false\)/)
  assert.match(window, /useEffect\(\(\) => \{ if \(ready && account && !locked\) takeOpenLink\(\) \}, \[ready, account, locked\]\)/)
  assert.match(window, /event\.type === 'open-link' && desktop\.value\?\.activeAccountUid && !desktop\.value\.appLock\.locked\) takeOpenLink\(\)/)
})
