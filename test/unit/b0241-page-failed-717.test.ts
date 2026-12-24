import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// #717: the page that could not be drawn let nobody answer main before a quit, so the app refused to quit from it; and a page
// that crashed left an empty window the Dock only brought back.
const main = readFileSync('src/renderer/src/main.tsx', 'utf8'), index = readFileSync('src/main/index.ts', 'utf8')

test('a drawn page answers with what its fields could save; a failed one lets the app go', async () => {
  const { putAwayForClose, pageFailed } = await import('../../src/renderer/src/app/page-close')
  assert.equal(await putAwayForClose(async () => {}), true)
  assert.equal(await putAwayForClose(async () => { throw new Error('not saved') }), false, 'words that could not be saved still stop the quit')
  pageFailed()
  let asked = 0
  assert.equal(await putAwayForClose(async () => { asked++; throw new Error('not saved') }), true)
  assert.equal(await putAwayForClose(() => { asked++; return new Promise(() => {}) }, 10), true, 'one that never answers does not hold it')
  assert.equal(asked, 2, 'what can still be put away is')
})
test('main is answered outside what React draws', () => {
  const app = main.slice(main.indexOf('function App()'), main.indexOf('preventFileDropNavigation()\n'))
  assert.doesNotMatch(app, /prepare-close/)
  assert.match(main, /\ndesktop\.on\(event => \{\n  if \(event\.type === 'prepare-close'\) void putAwayForClose\(\)/)
  assert.match(main, /componentDidCatch\(\): void \{ pageFailed\(\) \}/)
  assert.match(main, /onClick=\{\(\) => \{ window\.location\.reload\(\) \}\}/)
})
test('a crashed page is read anew when the window is asked for', () => {
  const show = index.slice(index.indexOf('function showWindow()'), index.indexOf('function showForTarget()'))
  assert.match(show, /if \(mainWindow\.webContents\.isCrashed\(\)\) mainWindow\.webContents\.reload\(\)\n  windowState\.show\(\)/)
})
