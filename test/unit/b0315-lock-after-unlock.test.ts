import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { controller, ui } from '../../src/renderer/src/app/ui'

// Review 12-04 09:1x (security pass of rehearsal 0315 -7 … -12): ⓐ (537bd5c2) refuses every layer asked for while the app
// is locked. P2 — a recovery code change still running when the app locks answers with the new code (and, past its time,
// the old one), and its box was refused: the person never saw the code. Such a box waits behind the lock and opens once
// unlocked (never over the lock screen). P3 — locking dropped the toasts' buttons once; a toast that comes while locked
// kept its button, pressable on the lock screen (ToastHost draws there).

test('LU-1 a box that must not be lost waits behind the lock and opens once unlocked', () => {
  controller.closeAllLayers()
  controller.setLocked(true)
  let told = false
  controller.showLayer(() => null, { afterUnlock: true, onClose: () => { told = true } })
  assert.equal(ui().layers.length, 0, 'not over the lock screen')
  assert.equal(told, false, 'not refused')
  controller.setLocked(false)
  assert.equal(ui().layers.length, 1, 'opens once unlocked')
  controller.closeAllLayers()
  assert.equal(told, true)
})

test('LU-2 a waiting box goes with the account (sign out while locked), told as closed', () => {
  controller.setLocked(true)
  let told = false
  controller.showLayer(() => null, { afterUnlock: true, onClose: () => { told = true } })
  controller.resetAccount()
  assert.equal(told, true)
  controller.setLocked(false)
  assert.equal(ui().layers.length, 0, 'nothing of the old account opens')
})

test('LU-3 a box asked for while locked without afterUnlock is still refused and told', () => {
  controller.setLocked(true)
  let told = false
  assert.equal(controller.showLayer(() => null, { onClose: () => { told = true } }), '')
  assert.equal(told, true)
  controller.setLocked(false)
  assert.equal(ui().layers.length, 0)
})

test('LU-4 a toast that comes while locked has no button; unlocked, buttons come again', () => {
  controller.setLocked(true)
  controller.toast('locked toast', 'default', { label: 'go', run: () => {} })
  assert.ok(ui().toasts.some(toast => toast.text === 'locked toast'))
  assert.ok(!ui().toasts.some(toast => toast.text === 'locked toast' && toast.action), 'no button behind the lock')
  controller.setLocked(false)
  controller.toast('open toast', 'default', { label: 'go', run: () => {} })
  assert.ok(ui().toasts.some(toast => toast.text === 'open toast' && toast.action))
})

test('LU-5 the new recovery code box is one that waits behind the lock', () => {
  // Its one box since 1-21's #579 (boxes/shown-codes.tsx), which settings use too.
  assert.match(readFileSync('src/renderer/src/boxes/shown-codes.tsx', 'utf8'), /function showBackupCode[\s\S]{0,500}controller\.showLayer\([^\n]*\n\s+\{ dismissible: false, afterUnlock: true/)
  assert.match(readFileSync('src/renderer/src/settings/security-boxes.tsx', 'utf8'), /import \{ showBackupCode as showNewCode \} from '\.\.\/boxes\/shown-codes'/)
})
