// Carried from the line after March (tests of ee8499757).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'

// P2 gaps-80 U4: a folder that keeps archived chats (excludeArchived off, or one put in by hand) counted them on its tab, but its
// «모두 읽음» left them out, so the count stayed after it. tdesktop reads the folder's whole list (chat_filters_tabs_strip.cpp:90-94
// → menu_mark_as_read.cpp:116-128). Now «모두 읽음» reads what the tab counts: what folderContains admits.
test('G80-U4 a folder\'s «모두 읽음» reads the archived chats it counts', () => {
  const widget = readFileSync('src/renderer/src/dialogs/dialogs-widget.tsx', 'utf8')
  assert.match(widget, /item \? markAllReadEntry\('folder', foldered\.filter\(dialog => folderContains\(dialog, item, \{ uid: accountUid, contacts: contactSet \}, shownUnreadCount\(accountUid, dialog\)\)\), \[\]\)/)
})
