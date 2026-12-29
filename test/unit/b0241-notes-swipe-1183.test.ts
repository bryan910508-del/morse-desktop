import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'
import './b384-dom-stub'
import React, { createElement, type FunctionComponent } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { DialogsWidget } from '../../src/renderer/src/dialogs/dialogs-widget'
import { RecentlyDeletedScreen } from '../../src/renderer/src/dialogs/recently-deleted'
import { NewNote } from '../../src/renderer/src/notes/new-note'
import { NoteEditor } from '../../src/renderer/src/notes/note-editor'
import { NotesWidget } from '../../src/renderer/src/notes/notes-widget'
import { desktop } from '../../src/renderer/src/app/store'
import { controller, ui } from '../../src/renderer/src/app/ui'

// #1183 (the user, 12-28: «데스크탑 노트에서 뒤로가기 제스쳐 안된다»): two fingers to the right over a screen with an arrow back go where the arrow goes, as over a
// chat (B58) and a channel (#639). The real surfaces, their wheel listener on a stand-in element.
type Effect = { run: () => unknown; deps: readonly unknown[] | undefined }
const external = React.useSyncExternalStore; let effects: Effect[] = [], layer: unknown = null
Object.assign(React, { useSyncExternalStore: (subscribe: never, get: never) => external(subscribe, get, get), useEffect: (run: () => unknown, deps?: readonly unknown[]) => { effects.push({ run, deps }) } })
let revision = 0
beforeEach(() => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] }); layer = null
  desktop.replace({ revision: ++revision, activeAccountUid: 'me', dialogs: [], dialogStatus: 'ready', contacts: { items: [] }, preferences: {}, spaceNotes: null, accounts: [], folders: [], channels: { status: 'ready', items: [], posts: null } } as never)
  Object.assign(globalThis, { window: Object.assign(globalThis.window ?? {}, { morse: { recordSwipe: async () => {} } }) })
  Object.assign(globalThis.document, { querySelector: () => layer, elementFromPoint: () => null })
})
afterEach(() => mock.timers.reset())

function over<P extends object>(surface: FunctionComponent<P>, props: P): (deltaX: number, deltaY?: number) => void {
  effects = []; renderToStaticMarkup(createElement(surface, props))
  const element = new EventTarget(), swipes = effects.filter(({ deps }) => deps?.length === 1 && deps[0] !== null && typeof deps[0] === 'object' && 'current' in deps[0])
  assert.equal(swipes.length, 1, 'one surface, one swipe')
  for (const { run, deps } of swipes) { (deps![0] as { current: unknown }).current = element; run() }
  return (deltaX, deltaY = 0) => {
    for (let index = 0; index < 10; index++) element.dispatchEvent(Object.assign(new Event('wheel', { cancelable: true }), { deltaX, deltaY, deltaMode: 0, clientX: 5, clientY: 5 }))
    mock.timers.tick(400)
  }
}

test('#1183 the notes go back to the chats; scrolling, fingers left and an open box do not', () => {
  controller.openNote(null); const swipe = over(NotesWidget, { accountUid: 'me' })
  swipe(12); swipe(-3, 40); assert.equal(ui().section, 'notes')
  layer = {}; swipe(-12); assert.equal(ui().section, 'notes', 'a question or a menu is over it'); layer = null
  swipe(-12); assert.equal(ui().section, 'chats')
})

test('#1183 a note goes back to the notes, alone in the window or beside them, one step', () => {
  for (const oneColumn of [true, false]) {
    controller.openNote('n1'); const swipe = over(NoteEditor, { accountUid: 'me', noteId: 'n1', oneColumn, leftmost: oneColumn })
    layer = {}; swipe(-12); assert.equal(ui().noteId, 'n1'); layer = null
    swipe(-12); assert.deepEqual([ui().section, ui().noteId], ['notes', null])
  }
})

test('#1183 a new note goes back to the notes, and the recently deleted chats close', () => {
  controller.openNote('+n'); over(NewNote, { accountUid: 'me', pageId: '+n', oneColumn: true, leftmost: true })(-12); assert.deepEqual([ui().section, ui().noteId], ['notes', null])
  controller.openArchive(); controller.openDeleted(); assert.equal(ui().deleted, true)
  over(RecentlyDeletedScreen, { accountUid: 'me' })(-12); assert.deepEqual([ui().deleted, ui().archived], [false, true])
})

test('#1183 the archive goes back to the chats; the list of all stays', () => {
  controller.openArchive(); over(DialogsWidget, { accountUid: 'me' })(-12); assert.deepEqual([ui().section, ui().archived], ['chats', false])
  over(DialogsWidget, { accountUid: 'me' })(-12); assert.deepEqual([ui().section, ui().archived], ['chats', false])
  controller.openArchive(); controller.setQuery('운동'); over(DialogsWidget, { accountUid: 'me' })(-12); assert.equal(ui().archived, true, 'no arrow there while searching'); controller.setQuery('')
})
