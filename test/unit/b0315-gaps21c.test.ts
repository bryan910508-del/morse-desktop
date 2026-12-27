import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// P2 gaps-21 ★13 (reports/desktop/2026-12-06-p2-gaps-21.md) @42f8a36d4: a save said «파일을 저장했습니다.» and nothing more — with the
// folder not asked (the default) one could not tell where it went. tdesktop's toast names the folder as a link that shows the file
// (OverlayWidget::showSaveMsgToast, media/view/media_view_overlay_widget.cpp:993-1003 · :3563-3566, lng_mediaview_saved_to).
// The window gets a one-time token for the saved file, never its path; main shows it.
test('G21C-1 main hands back a token for the file it saved and shows that file when asked', () => {
  const main = readFileSync('src/main/index.ts', 'utf8'), preload = readFileSync('src/preload/index.ts', 'utf8'), model = readFileSync('src/shared/model.ts', 'utf8')
  assert.match(main, /const saved = await accounts\.requireActive\(identifier\(uid\)\)\.media\.save\(identifier\(requestId\), async name => \{/)
  assert.match(main, /return saved && chosen \? savedFiles\.remember\(chosen\) : false/)
  assert.match(main, /handle\('show-saved-file', token => \{/)
  assert.match(preload, /showSavedFile: token => ipcRenderer\.invoke\('morse:show-saved-file', token\)/)
  assert.match(model, /saveMedia\(accountUid: string, requestId: string\): Promise<string \| false>/)
})

test('G21C-2 both saves\' toasts offer to show the file', () => {
  for (const file of ['src/renderer/src/history/history-widget.tsx', 'src/renderer/src/media/media-viewer.tsx']) {
    const source = readFileSync(file, 'utf8')
    assert.match(source, /if \((saved|token)\) (?:\{ setSaved\([^\n]*; )?savedToast\(\1\)/, file)
  }
  const toast = readFileSync('src/renderer/src/app/saved-toast.ts', 'utf8')
  assert.match(toast, /controller\.toast\(tr\('파일을 저장했습니다\.'\), 'default', \{ label: desktop\.value\?\.platform === 'macOS' \? tr\('Finder에서 보기'\) : tr\('폴더에서 보기'\), run: \(\) => showSavedFile\(token\) \}\)/)
  assert.match(toast, /window\.morse\.showSavedFile\(token\)\.then\(shown => \{ if \(!shown\) controller\.toast\(tr\('저장한 파일을 찾을 수 없습니다/, '#509: gone since, it says so')
})

test('G21C-3 the tokens: kept a while, a few dozen at most, only for a file that is still there', () => {
  const saved = readFileSync('src/main/media/saved-files.ts', 'utf8')
  assert.match(saved, /export class SavedFiles/)
  assert.match(saved, /if \(this\.paths\.size > savedFilesMax\)/)
  assert.match(saved, /if \(!path \|\| !existsSync\(path\)\) return false/)
})
