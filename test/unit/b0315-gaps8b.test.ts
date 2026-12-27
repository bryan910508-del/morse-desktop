import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// P2 gaps-8 next three (reports/desktop/2026-12-05-p2-gaps-8.md #7 · #8 · #16, «정함(권장)») @42f8a36d4:
// #7 Esc with no chat open goes back to the first folder tab (Dialogs::Widget::escape, dialogs_widget.cpp:3030-3039).
// #8 an empty folder of one's own offers «폴더 편집» (dialogs_inner_widget.cpp:5025-5055, lng_filters_context_edit).
// #16 the main menu's version line opens the app's information (window_main_menu.cpp:390-415 — «Version …» · «About»).
test('G8B-1 Esc: a folder tab other than «전체» goes back to it once nothing else is open', () => {
  const window = readFileSync('src/renderer/src/window/main-window.tsx', 'utf8')
  assert.match(window, /if \(state\.archived\) \{ controller\.setArchived\(false\); return true \}\n\s*if \(state\.section === 'chats' && state\.folder !== 'all'\) \{ controller\.setFolder\('all'\); return true \}\n\s*return false/)
})

test('G8B-2 an empty folder of one\'s own offers «폴더 편집»', () => {
  const widget = readFileSync('src/renderer/src/dialogs/dialogs-widget.tsx', 'utf8')
  assert.match(widget, /\{openedFolder && <button type="button" className="intro-link" onClick=\{\(\) => showFolderEditBox\(accountUid, openedFolder\)\}>\{tr\('폴더 편집'\)\}<\/button>\}/)
  assert.match(widget, /const openedFolder = folder\.startsWith\('folder:'\) \? customFolders\.find\(item => `folder:\$\{item\.id\}` === folder\) \?\? null : null/)
})

test('G8B-3 the main menu\'s version line opens «Morse Desktop 정보»', () => {
  const menu = readFileSync('src/renderer/src/window/main-menu.tsx', 'utf8')
  assert.match(menu, /<footer className="main-menu-footer"><button type="button" className="main-menu-version" onClick=\{\(\) => \{ controller\.setMainMenu\(false\); showSettingsBox\(accountUid, 'about'\) \}\}>Morse Desktop \{appVersion\}<\/button><\/footer>/)
})
