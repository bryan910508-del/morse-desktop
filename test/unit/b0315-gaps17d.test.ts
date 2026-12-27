import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// P2 gaps-17 #10 (reports/desktop/2026-12-06-p2-gaps-17.md, overnight «더») @42f8a36d4: the Mac app menu's «About» opens the app's own
// about screen — version, update state, licence, open-source notices (global_menu_mac.mm:350-360 → AboutBox) — not Electron's stock
// panel. With no account window open (sign-in, lock) it keeps the system panel.
test('G17D-1 «Morse 정보» opens Settings › about in an open account window, the system panel otherwise', () => {
  const main = readFileSync('src/main/index.ts', 'utf8')
  assert.doesNotMatch(main, /\{ role: 'about' \}/)
  assert.match(main, /\{ label: tr\('Morse 정보'\), click: showAbout \}/)
  assert.match(main, /function showAbout\(\): void \{\n\s*if \(shutdown === 'running' && !screenLocked && accounts\.active && mainWindow && !mainWindow\.isDestroyed\(\)\) \{ windowState\.show\(\); emit\(\{ type: 'show-about' \}\); return \}\n\s*app\.showAboutPanel\(\)\n\}/)
  assert.match(readFileSync('src/shared/model.ts', 'utf8'), /\| \{ type: 'show-about' \}/)
  assert.match(readFileSync('src/renderer/src/window/main-window.tsx', 'utf8'), /useDesktopEvent\(event => \{ if \(event\.type === 'show-about'\) showSettingsBox\(accountUid, 'about'\) \}\)/)
  for (const file of ['en', 'ru', 'ja']) {
    const table = JSON.parse(readFileSync(`src/shared/i18n/${file}.json`, 'utf8')) as Record<string, string>
    assert.ok(table['Morse 정보'], file)
  }
})
