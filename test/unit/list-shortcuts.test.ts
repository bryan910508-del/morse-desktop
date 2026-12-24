import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { shortcutFor } from '../../src/shared/shortcuts'

// P2 gaps-4 #7 (review 11-28 13:0x 3): no key opens the archive or moves between folder tabs, where tdesktop has Ctrl+9
// (Command::ShowArchive, core/shortcuts.cpp:536) and Ctrl+Shift+↓/↑ (FolderNext / FolderPrevious, :531-532; Ctrl is ⌘ on
// macOS). Left out: Ctrl+R (tdesktop binds it to ReadChat and RecordVoice both, :539 · :544), Ctrl+Alt+Home/End (this
// table has no Alt) and Ctrl+1–8 (Morse's screens).
const key = (over: Partial<Parameters<typeof shortcutFor>[0]>) => ({ key: '', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...over })

test('⌘/Ctrl+9 is the archive; ⌘/Ctrl+Shift+↓/↑ the next and the previous folder', () => {
  assert.equal(shortcutFor(key({ key: '9', code: 'Digit9', metaKey: true }), 'macOS'), 'show-archive')
  assert.equal(shortcutFor(key({ key: '9', code: 'Digit9', ctrlKey: true }), 'Windows'), 'show-archive')
  assert.equal(shortcutFor(key({ key: 'ArrowDown', metaKey: true, shiftKey: true }), 'macOS'), 'next-folder')
  assert.equal(shortcutFor(key({ key: 'ArrowUp', ctrlKey: true, shiftKey: true }), 'Windows'), 'previous-folder')
  assert.equal(shortcutFor(key({ key: 'ArrowDown', ctrlKey: true }), 'Windows'), null)
})

test('the window opens the archive; the chat list moves its tabs, leaving the keys to a text field that has the focus', () => {
  const window = readFileSync('src/renderer/src/window/main-window.tsx', 'utf8')
  assert.match(window, /case 'show-archive': if \(!\(dialogs \?\? \[\]\)\.some\(dialog => dialog\.archived\) && !shownArchiveLine\(accountUid\)\) return false; controller\.openArchive\(\); return true/)
  const list = readFileSync('src/renderer/src/dialogs/dialogs-widget.tsx', 'utf8')
  assert.match(list, /if \(\(command !== 'next-folder' && command !== 'previous-folder'\) \|\| editableFocused\(\)\) return false/)
  assert.match(list, /const tabs: Folder\[\] = \[\.\.\.folders\.map\(tab => tab\.id\), \.\.\.customFolders\.map\(item => `folder:\$\{item\.id\}` as Folder\)\]/)
})
