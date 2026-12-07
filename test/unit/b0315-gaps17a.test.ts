import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// P2 gaps-17 ★1 (reports/desktop/2026-12-06-p2-gaps-17.md, review 12-06 07:3x ⑤) @42f8a36d4: ⌘, and the app menu's «설정», ⌘2 · ⌘J and
// «연락처», F1 and «도움말 › 키보드 단축키 보기» open what they name (global_menu_mac.mm:364-376 Preferences → showSettings ·
// dialogs_inner_widget.cpp:6398-6401 ShowContacts). The keys and the menu sent the command, but the window took none of the three
// (main-window.tsx's switch fell to `default: return false`) — on every line, the released ones too.
test('G17A-1 the window takes show-settings, show-contacts and show-shortcuts', () => {
  const window = readFileSync('src/renderer/src/window/main-window.tsx', 'utf8')
  assert.match(window, /case 'show-settings': showSettingsBox\(accountUid\); return true/)
  assert.match(window, /case 'show-contacts': showContactsBox\(accountUid\); return true/)
  assert.match(window, /case 'show-shortcuts': showShortcutsBox\(desktop\.value\?\.platform \?\? 'unsupported'\); return true/)
})

test('G17A-2 every command the app menu sends is taken somewhere in the window', () => {
  const main = readFileSync('src/main/index.ts', 'utf8')
  const sent = [...new Set([...main.matchAll(/item\('([a-z-]+)'\)/g)].map(match => match[1]!))]
  assert.ok(sent.length >= 5, 'the menu\'s items')
  const renderer = ['src/renderer/src/window/main-window.tsx', 'src/renderer/src/dialogs/dialogs-widget.tsx', 'src/renderer/src/history/compose.tsx', 'src/renderer/src/history/history-widget.tsx']
    .map(file => readFileSync(file, 'utf8')).join('\n')
  for (const command of sent) assert.match(renderer, new RegExp(`'${command}'`), `${command} is taken`)
})
