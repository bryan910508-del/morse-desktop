import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { macWindowOptions, windowBackgroundColor, windowGlass } from '../../src/main/window-look'

// Review 21:2x ⑦ (reports/desktop/2026-11-19-plan-liquid-glass.md A안): on macOS the window takes the system's sidebar
// material behind the chat list (Electron vibrancy 'sidebar', NSVisualEffectView — the official API; Electron 44 has no
// glass API, electron/electron#50415 closed), with the title bar folded into the window (hiddenInset). Windows is untouched.
// #1292 (the user, 12-29): the grey words of the list were lost on what showed through; no Mac shows it any more.
test('nothing shows through the window, and it opens and changes theme on the theme\'s own colour', () => {
  assert.equal(windowGlass(), false)
  for (const [theme, dark, colour] of [['light', false, '#F5F6F8'], ['dark', true, '#191B1F'], ['black', true, '#000000']] as const)
    assert.equal(windowBackgroundColor({ glass: windowGlass(), theme, dark }), colour)
  const tokens = readFileSync('src/renderer/src/styles/tokens.css', 'utf8'), main = readFileSync('src/main/index.ts', 'utf8')
  assert.deepEqual([...tokens.matchAll(/--window-bg: (#\w+);/g)].map(found => found[1]), ['#F5F6F8', '#191B1F', '#000000'])
  assert.match(main, /function glassNow\(\): boolean \{ return windowGlass\(\) \}/)
  assert.match(main, /function applyTheme\(\): void \{[^}]*applyWindowLook\(\)/)
})

test('the first frame is the window\'s own colour, the theme\'s, on a Mac and on Windows; the login and lock screens lie on the same', () => {
  const css = readFileSync('src/renderer/src/styles/window.css', 'utf8'), auth = readFileSync('src/renderer/src/styles/auth.css', 'utf8')
  const page = readFileSync('src/renderer/src/main.tsx', 'utf8'), main = readFileSync('src/main/index.ts', 'utf8')
  // No platform is known before the first snapshot; the page is clear only then, and only while the spinner turns (a failure's words keep a ground).
  assert.match(css, /:root:is\(:not\(\[data-platform\]\), \[data-platform="unsupported"\]\) :is\(body, \.boot:has\(> \.spinner\)\) \{ background: transparent \}/)
  assert.match(css, /\.boot \{[^}]*background: var\(--window-bg\)/)
  assert.match(page, /snapshot\?\.platform \?\? 'unsupported'/); assert.match(page, /root\.dataset\.platform = platform/)
  assert.match(page, /if \(!ready\) return <div className="boot">.*<p>\{failure\}<\/p> : <span className="spinner"/)
  // The window has the theme's colour from its making on every system: no platform is asked for it.
  assert.match(main, /\.\.\.macWindowOptions\(process\.platform\), [^\n]*\n\s*backgroundColor: windowBackground\(\),/)
  for (const screen of ['intro', 'lock-screen']) assert.match(auth, new RegExp(`\\n\\.${screen} \\{[^}]*background: var\\(--window-bg\\)`))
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
