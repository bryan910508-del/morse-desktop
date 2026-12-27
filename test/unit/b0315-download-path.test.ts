import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { askDownloadDefault, downloadAsk, uniqueDownloadName } from '../../src/shared/download-path'
import { DownloadFolder } from '../../src/main/platform/download-folder'
import { defaultPreferences } from '../../src/shared/model'
import { preferencePatch } from '../../src/shared/validation'

// D16 common part (review 12-03 13:4x ②; the default is the user's to choose — handoff/ask-user-d16-download-path.md):
// tdesktop's «Download path» and «Ask download path for every file» (settings_advanced.cpp BuildDataStorageSection,
// boxes/download_path_box.cpp; core_settings.h _askDownloadPath). Until the user answers, the default stays today's —
// asked every time (one constant). The folder is chosen only through main's folder picker and kept by main, never
// written by the window (a window able to name a folder could make saves land anywhere without asking).
// User 12-03 16:1x (through the review, «권장대로해라»): (나) Telegram's — nothing chosen saves into the folder without asking
// (tdesktop _askDownloadPath = false); «파일마다 저장 위치 묻기» turns asking back on.
test('F-1 asking: off when nothing was chosen, as tdesktop (one constant); a choice made wins', () => {
  assert.equal(askDownloadDefault, false)
  assert.equal(defaultPreferences.askDownloadPath, null)
  assert.equal(downloadAsk(null), false)
  assert.equal(downloadAsk(false), false)
  assert.equal(downloadAsk(true), true)
  assert.deepEqual(preferencePatch({ askDownloadPath: false }), { askDownloadPath: false })
  assert.throws(() => preferencePatch({ askDownloadPath: 'yes' }))
  assert.throws(() => preferencePatch({ downloadFolder: '/tmp' }), 'the window never names the folder')
})

test('F-2 saved without asking, a name taken gets « (1)», « (2)» … before its extension', () => {
  const taken = new Set(['a.jpg', 'a (1).jpg', 'notes'])
  assert.equal(uniqueDownloadName('b.jpg', name => taken.has(name)), 'b.jpg')
  assert.equal(uniqueDownloadName('a.jpg', name => taken.has(name)), 'a (2).jpg')
  assert.equal(uniqueDownloadName('notes', name => taken.has(name)), 'notes (1)')
})

test('F-3 main keeps the folder: a chosen one while it is there, else the Downloads folder', () => {
  const root = mkdtempSync(join(tmpdir(), 'morse-dl-'))
  try {
    const chosen = join(root, 'chosen'), fallback = join(root, 'Downloads')
    mkdirSync(chosen); mkdirSync(fallback)
    const folder = new DownloadFolder(join(root, 'download-folder.json'), () => fallback)
    assert.deepEqual(folder.get(), { path: fallback, custom: false })
    folder.set(chosen)
    assert.deepEqual(new DownloadFolder(join(root, 'download-folder.json'), () => fallback).get(), { path: chosen, custom: true }, 'kept across a restart')
    rmSync(chosen, { recursive: true })
    assert.deepEqual(folder.get(), { path: fallback, custom: false }, 'gone: Downloads')
    assert.throws(() => folder.set('relative/path'))
    folder.reset()
    assert.deepEqual(folder.get(), { path: fallback, custom: false })
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('F-4 wired: the save asks or not by the choice; the folder only through main\'s picker; two rows', () => {
  const main = readFileSync('src/main/index.ts', 'utf8')
  assert.match(main, /if \(downloadAsk\(settings\.preferences\.askDownloadPath\)\) \{/)
  assert.match(main, /handle\('choose-download-folder', async \(\) => \{\n\s+if \(screenLocked\)/)
  assert.match(main, /properties: \['openDirectory', 'createDirectory'\]/)
  const settings = readFileSync('src/renderer/src/settings/settings-box.tsx', 'utf8')
  assert.match(settings, /label=\{tr\('저장 위치'\)\}/)
  assert.match(settings, /<Toggle label=\{tr\('파일마다 저장 위치 묻기'\)\}/)
})
