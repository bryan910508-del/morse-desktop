import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import './b384-dom-stub'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { InstallingUpdate } from '../../src/renderer/src/window/installing-update'
import { setLanguage } from '../../src/shared/i18n'

// #506 (user's Mac 12-21 20:04, 0.241.60 → 61): the update was called off — the app, gone with no word for two minutes, was opened
// again by hand. And its button stood there before Squirrel had unpacked the new version, so the press closed the accounts and waited.
test('#506: on macOS the update is offered once Squirrel has it ready, elsewhere once it is downloaded', () => {
  const updates = readFileSync('src/main/platform/app-updates.ts', 'utf8')
  assert.match(updates, /autoUpdater\.on\('update-downloaded', info => this\.set\(\{ status: mac \? 'downloading' : 'ready', version: info\.version, progress: 1 \}\)\)/)
  assert.match(updates, /if \(mac\) \(require\('electron'\) as typeof import\('electron'\)\)\.autoUpdater\.on\('update-downloaded', \(\) => \{ this\.squirrel\.heard\(\); this\.set\(\{ status: 'ready', progress: 1 \}\) \}\)/)
  // The archive comes first, Squirrel's own word after it — what this rests on in electron-updater.
  const mac = readFileSync('node_modules/electron-updater/out/MacUpdater.js', 'utf8')
  assert.ok(mac.indexOf('this.dispatchUpdateDownloaded(event)') > 0 && mac.indexOf('this.dispatchUpdateDownloaded(event)') < mac.indexOf('this.nativeUpdater.checkForUpdates()'))
})

test('#506: closing to install, the window says so and that it comes back by itself; an ordinary quit does not', () => {
  const main = readFileSync('src/main/index.ts', 'utf8'), quit = main.slice(main.indexOf("app.on('before-quit'"))
  assert.match(quit, /const told = appUpdates\.requested \? new Promise\(resolve => setTimeout\(resolve, 2500\)\) : null\n\s+if \(told\) emit\(\{ type: 'installing-update' \}\)/)
  assert.match(quit, /finally \{ await told; shutdown = 'done'/)
  assert.ok(quit.indexOf("type: 'installing-update'") > quit.indexOf("shutdown = 'running'"), 'not before the drafts are safe')
  assert.match(readFileSync('src/renderer/src/main.tsx', 'utf8'), /return <><MainWindow \/>\{installing && <InstallingUpdate \/>\}<\/>/)
  const said: Record<string, RegExp> = { ko: /업데이트를 설치하고 있어요<\/h1><p>끝나면 저절로 다시 열려요\. 직접 열지 않아도 돼요\./, en: /Installing the update<\/h1><p>Morse will reopen by itself/, ru: /Устанавливаем обновление<\/h1><p>Morse откроется сам/ }
  try { for (const [language, words] of Object.entries(said)) { setLanguage(language as 'ko'); assert.match(renderToStaticMarkup(createElement(InstallingUpdate)), words) } } finally { setLanguage('ko') }
})
