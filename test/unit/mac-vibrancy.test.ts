import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { macWindowOptions, windowBackgroundColor, windowGlass } from '../../src/main/window-look'

// Review 21:2x ⑦ (reports/desktop/2026-11-19-plan-liquid-glass.md A안): on macOS the window takes the system's sidebar
// material behind the chat list (Electron vibrancy 'sidebar', NSVisualEffectView — the official API; Electron 44 has no
// glass API, electron/electron#50415 closed), with the title bar folded into the window (hiddenInset). «Reduce
// transparency» (nativeTheme.prefersReducedTransparency) keeps it opaque. Windows is untouched.
test('glass only on macOS, and never with «Reduce transparency»', () => {
  assert.equal(windowGlass('darwin', false), true)
  assert.equal(windowGlass('darwin', true), false)
  assert.equal(windowGlass('win32', false), false)
  assert.equal(windowGlass('linux', false), false)
})

test('the mac window: the title bar folded in, the material following the window; nothing on Windows', () => {
  assert.deepEqual(macWindowOptions('darwin'), { titleBarStyle: 'hiddenInset', visualEffectState: 'followWindow' })
  assert.deepEqual(macWindowOptions('win32'), {})
})

test('the window\'s own colour: clear under glass, else the theme\'s as before', () => {
  assert.equal(windowBackgroundColor({ glass: true, theme: 'light', dark: false }), '#00000000')
  assert.equal(windowBackgroundColor({ glass: false, theme: 'light', dark: false }), '#F5F6F8')
  assert.equal(windowBackgroundColor({ glass: false, theme: 'system', dark: true }), '#191B1F')
  assert.equal(windowBackgroundColor({ glass: false, theme: 'black', dark: true }), '#000000')
})

test('main applies it at creation and whenever the system look changes; the renderer learns it from the snapshot', () => {
  const main = readFileSync('src/main/index.ts', 'utf8')
  assert.match(main, /\.\.\.macWindowOptions\(process\.platform\), \.\.\.\(glassNow\(\) \? \{ vibrancy: 'sidebar' as const \} : \{\}\),/)
  assert.match(main, /nativeTheme\.on\('updated', \(\) => \{\n\s*applyWindowLook\(\)/)
  assert.match(main, /function applyWindowLook\(\): void \{\n\s*if \(!mainWindow \|\| mainWindow\.isDestroyed\(\)\) return\n\s*if \(process\.platform === 'darwin'\) mainWindow\.setVibrancy\(glassNow\(\) \? 'sidebar' : null\)\n\s*mainWindow\.setBackgroundColor\(windowBackground\(\)\)/)
  assert.match(main, /windowGlass: glassNow\(\),/)
  assert.match(readFileSync('src/renderer/src/main.tsx', 'utf8'), /root\.dataset\.glass = String\(glass\)/)
  const css = readFileSync('src/renderer/src/styles/window.css', 'utf8')
  // Phase1 22:08: the notes list painted its own card colour over the material (notes.css .notes-widget); the column's
  // panels are cleared too.
  assert.match(css, /:root\[data-glass="true"\] :is\(body, \.window, \.column-left, \.column-left > :not\(\.dialogs-update\), \.column-left \.top-bar, \.column-left \.notes-widget\) \{ background: transparent \}/)
  assert.match(css, /:root\[data-glass="true"\] \.column-main \{ background: var\(--window-bg\) \}/)
  assert.match(css, /:root\[data-platform="macOS"\]:not\(\[data-full-screen="true"\]\) :is\(\.window, \.third-layer\) \.top-bar \{ height: calc\(var\(--top-bar\) \+ 28px\); padding-top: 28px \}/)
})
