import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// #150 (review 12-01 20:3x, 1-07 P3): a note's pin and delete were only in the open note's header menu; the list row had no
// right-click menu. tdesktop's chat list row offers its entry menu on right-click (dialogs/dialogs_inner_widget.cpp:3954
// contextMenuEvent → :4012 FillDialogsEntryMenu). Now a note row does too: «고정 / 고정 해제» and «노트 삭제». The note open in
// the editor is acted on by its editor (its unsaved changes and device draft are the editor's); another note's device
// draft goes before it is deleted.
const read = (path: string): string => { try { return readFileSync(path, 'utf8') } catch { return '' } }

test('N-1 a note row opens a menu on right-click with pin and delete', () => {
  const widget = read('src/renderer/src/notes/notes-widget.tsx')
  assert.match(widget, /className=\{`note-row\$\{selected === row\.id \? ' active' : ''\}`\} onClick=\{\(\) => controller\.openNote\(row\.id\)\}\s*onContextMenu=\{event => \{ event\.preventDefault\(\); noteRowMenu\(accountUid, requestId, row, pointFor\(event, event\.currentTarget\)\) \}\}/)
  const actions = read('src/renderer/src/notes/note-actions.tsx')
  assert.match(actions, /export function noteRowMenu\(/)
  assert.match(actions, /label: row\.pinned \? tr\('고정 해제'\) : tr\('고정'\)/)
  assert.match(actions, /label: tr\('노트 삭제'\)/)
})

test('N-2 the open note is pinned by its editor, and is deleted once its editor has written its last words down', () => {
  const actions = read('src/renderer/src/notes/note-actions.tsx'), editor = read('src/renderer/src/notes/note-editor.tsx'), changes = read('src/renderer/src/notes/note-changes.ts')
  assert.match(actions, /const open = openNoteActions\.get\(row\.id\)/)
  assert.match(changes, /back\.push\(await editor\.letGo\(\)\)/)
  assert.match(editor, /const actions = \{ togglePin: \(\) => togglePinRef\.current\(\), letGo: \(\) => letGoRef\.current\(\), words: [^\n]+ \}\n\s+openNoteActions\.set\(noteId, actions\)/)
})
