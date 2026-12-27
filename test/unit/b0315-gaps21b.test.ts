import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// P2 gaps-21 ★14 (reports/desktop/2026-12-06-p2-gaps-21.md) @42f8a36d4: on a Mac the file's menu said «폴더에서 보기»; tdesktop says
// «Show in Finder» there and «Show in Folder» elsewhere (history/view/history_view_context_menu.cpp:491-495,
// lng_context_show_in_finder · lng_context_show_in_folder). One helper makes the entry for the chat, shared media and the inquiry room.
test('G21B-1 a file\'s «show» entry names Finder on a Mac', () => {
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(widget, /return \{ label: desktop\.value\?\.platform === 'macOS' \? tr\('Finder에서 보기'\) : tr\('폴더에서 보기'\), icon: <FolderOpen size=\{18\} \/>/)
  for (const locale of ['en', 'ru', 'ja']) assert.ok(JSON.parse(readFileSync(`src/shared/i18n/${locale}.json`, 'utf8'))['Finder에서 보기'], locale)
})
