import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { shortcutFor, shortcuts, type ShortcutInput } from '../../src/shared/shortcuts'

// P2 gaps 3 #2 (review 11-27 21:4x 3): ⌘L (Ctrl+L on Windows) locks the app, as tdesktop's Command::Lock
// (core/shortcuts.cpp:483 «ctrl+l», «meta» on macOS) does — only with a local passcode and while not locked
// (core/application.cpp:2049-2055); otherwise the key does nothing.

const key = (input: Partial<ShortcutInput>): ShortcutInput => ({ key: 'l', code: 'KeyL', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...input })

test('⌘L on macOS and Ctrl+L on Windows, also with a Hangul input source; no other modifier', () => {
  assert.equal(shortcutFor(key({ metaKey: true }), 'macOS'), 'lock-app')
  assert.equal(shortcutFor(key({ ctrlKey: true }), 'Windows'), 'lock-app')
  assert.equal(shortcutFor(key({ key: 'ㅣ', metaKey: true }), 'macOS'), 'lock-app')
  assert.equal(shortcutFor(key({ metaKey: true, shiftKey: true }), 'macOS'), null)
  assert.equal(shortcutFor(key({ ctrlKey: true }), 'macOS'), null)
  assert.equal(shortcuts['lock-app'].label, '앱 잠그기')
})

test('the window locks only when a local passcode is set; main locks only an unlocked app', () => {
  const window = readFileSync('src/renderer/src/window/main-window.tsx', 'utf8')
  assert.match(window, /case 'lock-app': if \(!lockEnabled\) return false; void window\.morse\.appLock\.lock\(\)\.catch\(\(\) => \{\}\); return true/)
  assert.match(window, /const lockEnabled = useDesktop\(snapshot => snapshot\?\.appLock\?\.enabled \?\? false\)/)
  const main = readFileSync('src/main/index.ts', 'utf8')
  assert.match(main, /function lockApp\(\): void \{\s*if \(!appLock\?\.enabled \|\| appLock\.locked\) return/)
})
