import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { mock, test } from 'node:test'
import * as React from 'react'
import Database from 'better-sqlite3-multiple-ciphers'
import './b384-dom-stub'
import { SpaceNotesReader } from '../../src/main/accounts/space-notes'
import { NoteTextSaves } from '../../src/main/accounts/space-note-text-save'
import { NoteTextSaveFailure } from '../../src/main/network/space-note-text-save-write'
import { executeNoteEditDraft } from '../../src/main/storage/space-note-edit-drafts'
import { executeNoteChange, noteChangeTable, type StoredNoteChange } from '../../src/main/storage/note-change-table'
import type { NoteChange } from '../../src/shared/note-changes'
import { executeNoteTextSave } from '../../src/main/storage/space-note-text-save-table'
import { noteEditDraftStart } from '../../src/shared/space-note-edit-drafts'
import { desktop } from '../../src/renderer/src/app/store'
import { controller, ui } from '../../src/renderer/src/app/ui'
import { draftFlushers } from '../../src/renderer/src/app/drafts'
import { popupMenu, type MenuEntry } from '../../src/renderer/src/ui/popup-menu'
import { openNotesList } from '../../src/renderer/src/notes/notes-state'
import { NoteEditor } from '../../src/renderer/src/notes/note-editor'
import { NoteField } from '../../src/renderer/src/notes/note-field'

// #743 (review 12-24) · #360 (contracts/360-note-autosave.md): the note editor over the real store, the real saves and the real note list, whose
// rows the test gives. The component runs here as React would run it.
type Element = { type: unknown; props: Record<string, unknown> }
const flat = (node: unknown): Element[] => Array.isArray(node) ? node.flatMap(flat) : node && typeof node === 'object' && 'props' in node ? [node as Element, ...flat((node as Element).props.children)] : []
const wrote = (node: unknown): string => typeof node === 'string' ? node : Array.isArray(node) ? node.map(wrote).join('') : node && typeof node === 'object' && 'props' in node ? wrote((node as Element).props.children) : ''
const internals = (React as unknown as Record<string, { H: unknown }>).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE!
let inside = false
Object.defineProperty(globalThis.document, 'activeElement', { configurable: true, get: () => inside ? { matches: () => true } : { matches: () => false } })
function mount<P>(component: (props: P) => unknown, props: P) {
  const slots: { value?: unknown; deps?: unknown[] | undefined; end?: (() => void) | void }[] = []
  let at = 0, tree: unknown, waiting: (() => void)[] = [], gone = false, busy = false, again = false
  const slot = () => slots[at] ? slots[at++]! : (slots.push({}), slots[at++]!)
  const same = (mine: { deps?: unknown[] | undefined }, deps?: unknown[]): boolean => Boolean(mine.deps && deps && deps.length === mine.deps.length && deps.every((each, index) => Object.is(each, mine.deps![index])))
  const effect = (run: () => (() => void) | void, deps?: unknown[]): void => { const mine = slot(); if (!same(mine, deps)) { mine.deps = deps; waiting.push(() => { mine.end?.(); mine.end = run() }) } }
  const memo = (make: () => unknown, deps?: unknown[]): unknown => { const mine = slot(); if (!same(mine, deps)) { mine.deps = deps; mine.value = make() } return mine.value }
  const hooks = {
    useState: (init: unknown) => { const mine = slot(); if (!('value' in mine)) mine.value = typeof init === 'function' ? (init as () => unknown)() : init
      return [mine.value, (next: unknown) => { const value = typeof next === 'function' ? (next as (old: unknown) => unknown)(mine.value) : next; if (!Object.is(value, mine.value)) { mine.value = value; render() } }] },
    useRef: (value: unknown) => { const mine = slot(); if (!('value' in mine)) mine.value = { current: value }; return mine.value }, useEffect: effect, useLayoutEffect: effect, useMemo: memo, useCallback: (f: unknown, deps?: unknown[]) => memo(() => f, deps),
    useSyncExternalStore: (subscribe: (listen: () => void) => () => void, get: () => unknown) => { effect(() => subscribe(() => { render() }), []); return get() }, useContext: (context: { _currentValue?: unknown }) => context._currentValue
  }
  const render = (): void => {
    if (gone) return
    if (busy) { again = true; return }
    busy = true
    do {
      again = false; at = 0; const before = internals.H; internals.H = hooks
      try { tree = component(props) } finally { internals.H = before }
      for (const each of flat(tree)) if (each.type === 'section' && each.props.ref) (each.props.ref as { current: unknown }).current = Object.assign(new EventTarget(), { contains: () => inside })
      const runs = waiting; waiting = []; for (const run of runs) run()
    } while (again)
    busy = false
  }
  render()
  return { get all() { return flat(tree) }, get text() { return wrote(tree) }, end() { gone = true; for (const each of slots) each.end?.() } }
}

const uid = 'me', settle = async (): Promise<void> => { for (let i = 0; i < 40; i++) await new Promise(resolve => setImmediate(resolve)) }
const behind = new Set<() => void>()
Object.assign(globalThis.window, { addEventListener: (kind: string, listen: () => void) => { if (kind === 'blur') behind.add(listen) }, removeEventListener: (kind: string, listen: () => void) => { if (kind === 'blur') behind.delete(listen) } })
let revision = 0
// `disk`: what the app that was here before left on this device.
function world(first: { title: string; body: string; at?: number } = { title: '메모', body: '하나' }, disk?: Buffer) {
  const db = disk ? new Database(disk) : new Database(':memory:'), worker = readFileSync('src/main/storage/delivery-worker.ts', 'utf8')
  for (const name of ['space_note_edit_drafts', 'space_note_text_saves', 'space_note_creations']) if (!disk) db.exec(new RegExp(`CREATE TABLE IF NOT EXISTS ${name}\\s*\\([\\s\\S]*?\\)\\s*(?:STRICT|WITHOUT ROWID)?\\s*;`).exec(worker)![0])
  db.exec(noteChangeTable)
  const requestId = randomUUID(), notes = new SpaceNotesReader(uid, { signal: new AbortController().signal } as never, () => true, () => {}), list = notes as unknown as Record<string, unknown>
  list.owner = { requestId, abort: new AbortController(), reader: { close() {} } }
  // The note on the server, each write a version later.
  const server = { at: 5, ...first, online: true, gone: false, made: null as null | { id: string; title: string; body: string; at: number }, sent: [] as string[], before: (async () => {}) as () => Promise<void>, after: (async () => {}) as () => Promise<void> }
  const now = () => ({ version: `${server.at}:0`, title: server.title, body: server.body })
  const saves = new NoteTextSaves(uid, (async (command: never) => executeNoteTextSave(db, command, uid)) as never, {
    online: () => server.online,
    write: async (request, signal) => {
      await Promise.race([server.before(), new Promise((_, reject) => { signal.addEventListener('abort', () => { reject(new NoteTextSaveFailure('unknown')) }, { once: true }) })])
      const made = server.made
      if (made?.id === request.noteId && request.draft.baseVersion === `${made.at}:0`) { made.at++; made.title = request.draft.title; made.body = request.draft.body; return `${made.at}:0` }
      if (server.gone || request.draft.baseVersion !== `${server.at}:0`) throw new NoteTextSaveFailure('unknown', true)
      server.at++; server.title = request.draft.title; server.body = request.draft.body; server.sent.push(`${server.title}|${server.body}`); const version = `${server.at}:0`; await server.after(); return version
    },
    create: async request => { assert.equal(server.made, null, 'made once'); server.made = { id: request.id, title: request.draft.title, body: request.draft.body, at: 40 } },
    read: async id => { if (!server.online) throw new Error('offline'); if (id === 'n1') return server.gone ? null : now(); return server.made && { version: `${server.made.at}:0`, title: server.made.title, body: server.made.body } }
  })
  const publish = (): void => { desktop.replace({ revision: ++revision, activeAccountUid: uid, dialogs: [], contacts: { items: [] }, preferences: {}, channelOperations: [], spaceNotes: { ...notes.snapshot, shelf: true }} as never) }
  // The list as main has it: the note as the server has it, or `null` while its line is away — or, with `rest`, a list that stands without it.
  const show = (note: ReturnType<typeof now> | null = now(), request = requestId, rest?: 'none' | 'loading', id = 'n1'): void => {
    const row = note && { id, ...note, preview: note.body, created: null, updated: { seconds: Number(note.version.split(':')[0]), nanoseconds: 0, id }, pinned: false }
    list.notes = new Map(row ? [[row.id, row]] : []); list.selectedId = row ? row.id : null; list.value = { ...(list.value as object), requestId: request, status: row || rest ? 'ready' : 'loading', ...(rest ? { rest } : {}), rows: row ? [row] : [] }; publish()
  }
  // Written on a phone.
  const phone = (body: string): void => { server.at += 3; server.body = body }
  const toasts: string[] = []; let menu: MenuEntry[] = []
  ;(controller as unknown as { toast(text: string): void }).toast = text => { if (text) toasts.push(text) }
  // Every question is answered yes.
  const asked: string[] = []
  ;(controller as unknown as { showLayer(draw: (close: () => void) => unknown): void }).showLayer = draw => { const box = flat(draw(() => {}))[0]!; asked.push(String(box.props.title)); const buttons = flat(box.props.buttons); (buttons.at(-1)!.props.onClick as () => void)() }
  popupMenu.open = (_point, entries) => { menu = entries }
  const rows = () => (db.prepare('SELECT COUNT(*) AS n FROM space_note_text_saves').get() as { n: number }).n
  Object.assign(globalThis.window, { morse: {
    selectSpaceNote: async () => {}, readNoteEditDraft: async (_uid: string, target: { noteId: string }) => executeNoteEditDraft(db, { kind: 'note-edit-draft-read', target }, uid),
    startNoteEditDraft: async (_uid: string, raw: unknown) => { const target = noteEditDraftStart(raw); return executeNoteEditDraft(db, { kind: 'note-edit-draft-seed', target: { noteId: target.noteId }, draft: notes.editDraftSource(target), revision: randomUUID() }, uid) },
    saveNoteEditDraft: async (_uid: string, request: { noteId: string }) => executeNoteEditDraft(db, { kind: 'note-edit-draft-write', request: { ...request, noteId: saves.at(request.noteId) } as never }, uid),
    // «내 편집 유지»: the note read from the server, and the draft put over it, as accounts/space-note-edit-comparison.ts does.
    compareNoteEditDraft: async () => ({ current: server.online ? now() : null, message: '' }), rebaseNoteEditDraft: async (_uid: string, request: never) => executeNoteEditDraft(db, { kind: 'note-edit-draft-rebase', request }, uid), closeNoteEditComparison: async () => {},
    saveSpaceNoteText: (_uid: string, noteId: string) => saves.save(noteId), stopSpaceNoteText: (_uid: string, noteId: string) => saves.stop(noteId),
    changeNotes: async (_uid: string, change: NoteChange) => { executeNoteChange(db, { kind: 'note-change-add', change }, uid) }
  } })
  // The list is opened as the screen opens it, under the request the reader above answers to.
  const api = (globalThis.window as unknown as { morse: Record<string, unknown> }).morse, own = crypto.randomUUID
  api.openSpaceNotes ??= async () => {}; api.closeSpaceNotes ??= async () => {}
  crypto.randomUUID = () => requestId; void openNotesList(uid); crypto.randomUUID = own; show()
  const draft = () => (executeNoteEditDraft(db, { kind: 'note-edit-draft-read', target: { noteId: 'n1' } }, uid) as { draft: { baseVersion: string; title: string; body: string } | null }).draft
  const edit = () => { const editor = mount(NoteEditor, { accountUid: uid, noteId: 'n1', oneColumn: false, leftmost: false }), title = () => editor.all.find(each => each.props.className === 'note-editor-title')!
    const reading = () => editor.all.find(each => each.type === NoteField)!, section = () => editor.all.find(each => each.type === 'section')!
    return { editor, title, enter: () => { inside = true; (title().props.onFocus as () => void)() }, type: (value: string) => { (title().props.onChange as (event: unknown) => void)({ target: { value } }) },
      text: () => reading().props.text as string,
      // A box pressed: the field gives the note with that one letter turned, and says it is to go at once.
      check: (mark: number) => { const now = reading().props.text as string; (reading().props.onChange as (text: string, now: boolean) => void)(`${now.slice(0, mark)}${now[mark] === ' ' ? 'x' : ' '}${now.slice(mark + 1)}`, true) },
      line: () => wrote(editor.all.find(each => String(each.props.className).startsWith('note-editor-status'))),
      save: () => { (section().props.onKeyDown as (event: unknown) => void)({ metaKey: true, key: 's', code: 'KeyS', preventDefault() {} }) },
      press: (label: string) => { const button = editor.all.find(each => each.type === 'button' && wrote(each) === label); assert.ok(button, label); (button.props.onClick as () => void)() },
      choose: (label: string) => { (editor.all.find(each => each.props['aria-label'] === '노트 메뉴')!.props.onClick as (event: unknown) => void)({ clientX: 1, clientY: 1, detail: 1, currentTarget: { getBoundingClientRect: () => ({ left: 0, top: 0, right: 1, bottom: 1, width: 1, height: 1 }) } })
        const entry = menu.find(each => each && typeof each === 'object' && 'label' in each && each.label === label); assert.ok(entry, label); (entry as { onSelect(): void }).onSelect() }, labels: () => menu.flatMap(each => each && typeof each === 'object' && 'label' in each ? [each.label] : []) } }
  return { db, list, now, show, phone, saves, server, draft, edit, toasts, asked, rows, changes: () => (executeNoteChange(db, { kind: 'note-changes-read' }, uid) as StoredNoteChange[]).map(row => row.change), end: async () => { inside = false; await saves.close(); db.close() } }
}
const pause = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms)), blur = (): void => { for (const each of [...behind]) each() }
const bar = /다른 곳에서 이 노트가 바뀌었어요/

test('#743 after ⌘S with the caret still there, what is typed with the line gone is kept, over the note as saved', async () => {
  const w = world(), e = w.edit(); await settle()
  e.enter(); await settle(); e.type('제목 하나'); await settle(); e.save(); await settle()
  assert.deepEqual(w.server.sent, ['제목 하나|하나']); w.show(); await settle()
  assert.equal(w.draft()?.baseVersion, '6:0', 'a draft is open for what comes next')
  w.show(null); e.type('제목 하나 둘'); await pause(450); await settle()
  assert.equal(w.draft()?.title, '제목 하나 둘'); assert.deepEqual(w.toasts, [])
  // Changed on the phone meanwhile: asked about, not written over.
  w.phone('전화기에서'); w.show(); await settle()
  assert.equal(w.draft()?.baseVersion, '6:0'); assert.match(e.editor.text, bar); assert.equal(w.server.sent.length, 1); assert.equal(e.title().props.value, '제목 하나 둘')
  e.save(); blur(); await settle(); assert.equal(w.server.sent.length, 1, 'nothing goes until the person has chosen'); e.editor.end(); await w.end()
})

test('#743 words typed before any draft was open stand on the note they were typed on', async () => {
  const w = world(), e = w.edit(); await settle()
  w.show(null); e.type('줄 없이'); w.phone('전화기에서'); w.show(); await pause(450); await settle()
  assert.equal(w.draft()?.baseVersion, '5:0'); assert.match(e.editor.text, bar); assert.equal(w.server.body, '전화기에서'); e.editor.end(); await w.end()
})

test('#743 · #360 «저장된 내용 보기» asks, and the words let go do not come back', async () => {
  const w = world(), e = w.edit(); await settle()
  e.enter(); await settle(); e.type('버릴 제목'); await settle(); w.phone('전화기에서'); w.show(); await settle(); assert.match(e.editor.text, bar)
  e.press('저장된 내용 보기'); await settle(); assert.deepEqual(w.asked, ['변경 버리기']); assert.doesNotMatch(e.editor.text, bar); assert.equal(e.title().props.value, '메모'); assert.equal(e.text(), '전화기에서')
  await w.saves.resume(); blur(); await settle(); assert.deepEqual(w.server.sent, []); assert.equal(w.draft()?.baseVersion, '8:0', 'the caret is there: a draft of the note as it is'); e.editor.end(); await w.end()
})

test('#743 a base from the window is asked for whole, and only where the list has none', () => {
  const at = { noteId: 'n1', requestId: 'r1', version: '5:0' }
  assert.deepEqual(noteEditDraftStart({ ...at, base: { title: 'a', body: 'b' } }), { ...at, base: { title: 'a', body: 'b' } }); assert.deepEqual(noteEditDraftStart(at), at)
  assert.throws(() => noteEditDraftStart({ ...at, base: { title: 'a' } })); assert.throws(() => noteEditDraftStart({ ...at, base: { title: 'x'.repeat(201), body: '' } }))
})

test('#360 it goes by itself 14 seconds after the last letter, the words and the caret left as they are', async () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const w = world(), e = w.edit(); await settle(); e.enter(); await settle()
    e.type('제'); mock.timers.tick(10000); await settle(); e.type('제목'); mock.timers.tick(13999); await settle(); assert.deepEqual(w.server.sent, [])
    mock.timers.tick(1); await settle(); assert.deepEqual(w.server.sent, ['제목|하나']); assert.equal(e.title().props.value, '제목'); assert.deepEqual(w.toasts, [])
    w.show(); await settle(); assert.doesNotMatch(e.editor.text, bar); mock.timers.tick(60000); await settle(); assert.equal(w.server.sent.length, 1, 'nothing new, nothing sent')
    e.choose('노트 삭제'); assert.deepEqual(e.labels(), ['고정', '노트에서 찾기', '공유', '텍스트 복사', '폴더로 이동', '노트 삭제']); assert.ok(!e.editor.all.some(each => each.type === 'button' && wrote(each) === '저장')); await settle(); e.editor.end(); await w.end()
  } finally { mock.timers.reset() }
})

test('#360 at once when the window goes behind and when the note is left, with the last letters', async () => {
  const w = world(), e = w.edit(); await settle(); blur(); await settle(); assert.deepEqual(w.server.sent, [], 'nothing typed')
  e.type('뒤로'); blur(); await settle(); assert.deepEqual(w.server.sent, ['뒤로|하나']); w.show(); await settle()
  e.type('나감'); e.editor.end(); await settle(); assert.deepEqual(w.server.sent, ['뒤로|하나', '나감|하나']); assert.equal(behind.size, 0); assert.equal(draftFlushers.size, 0); await w.end()
})

test('#360 what a phone wrote takes the place of a note I have not touched', async () => {
  const w = world(), e = w.edit(); await settle(); w.phone('전화기에서'); w.show(); await settle()
  assert.equal(e.text(), '전화기에서'); assert.doesNotMatch(e.editor.text, bar); e.type('이어서'); blur(); await settle(); assert.deepEqual(w.server.sent, ['이어서|전화기에서']); e.editor.end(); await w.end()
})

test('#360 typed while a save is on its way: my own save coming back is not another device, and the rest goes on it', async () => {
  const w = world(), e = w.edit(); await settle(); let open!: () => void; w.server.after = () => new Promise(resolve => { open = resolve })
  e.type('하나'); blur(); await settle(); e.type('하나 둘'); w.show(); await settle(); assert.doesNotMatch(e.editor.text, bar); assert.equal(e.title().props.value, '하나 둘'); assert.match(e.line(), /저장 중/)
  w.server.after = async () => {}; open(); await settle(); assert.doesNotMatch(e.editor.text, bar); blur(); await settle(); assert.deepEqual(w.server.sent, ['하나|하나', '하나 둘|하나']); e.editor.end(); await w.end()
})

test('#360 opened again with words typed after a save whose answer was lost: no question, they go', async () => {
  const w = world(), e = w.edit(); await settle(); w.server.after = async () => { w.server.online = false; throw new NoteTextSaveFailure('unknown') }
  e.type('하나'); blur(); await settle(); assert.match(e.line(), /저장하지 않은 변경이 있어요/); e.type('하나 둘'); e.editor.end(); await settle(); assert.equal(w.rows(), 1)
  w.server.after = async () => {}; w.server.online = true; w.show(); const again = w.edit(); await settle(); assert.equal(again.title().props.value, '하나 둘'); assert.doesNotMatch(again.editor.text, bar)
  assert.deepEqual(w.server.sent, ['하나|하나', '하나 둘|하나']); assert.equal(w.rows(), 0); again.editor.end(); await w.end()
})

test('#360 opened again before the list has the saved note: the saved words show, and the next go on them', async () => {
  const w = world(), old = w.now(), e = w.edit(); await settle(); e.type('새 제목'); e.editor.end(); await settle(); w.show(old)
  const again = w.edit(); await settle(); assert.equal(again.title().props.value, '새 제목'); again.type('새 제목 둘'); blur(); await settle(); assert.deepEqual(w.server.sent, ['새 제목|하나', '새 제목 둘|하나']); again.editor.end(); await w.end()
})

test('#360 quitting waits for the words to be on this device, and three seconds at most for the server', async () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const w = world(), e = w.edit(); await settle(); e.enter(); await settle(); w.server.before = () => new Promise(() => {}); e.type('끄기 전')
    let done = false; const left = Promise.all([...draftFlushers].map(flush => flush())).then(() => { done = true }); await settle(); assert.equal(w.draft()?.title, '끄기 전'); assert.equal(done, false)
    mock.timers.tick(3000); await left; e.editor.end(); await w.end()
  } finally { mock.timers.reset() }
})

test('#360 a box pressed goes at once, and the next one right after it', async () => {
  const w = world({ title: '장', body: '- [ ] 우유\n- [ ] 빵' }), e = w.edit(); await settle(); for (const text of ['우유', '빵']) e.check(e.text().indexOf(text) - 3); await settle()
  assert.equal(w.server.body, '- [x] 우유\n- [x] 빵'); e.editor.end(); await w.end()
})

test('#1148 deleting a note while its save is on its way: it goes at once with every word, and the save leaves nothing behind', async () => {
  const w = world(); controller.openNote('n1'); const e = w.edit(); await settle(); w.server.before = () => new Promise(() => {})
  e.type('하나'); blur(); await settle(); e.type('둘'); e.choose('노트 삭제'); await settle()
  assert.deepEqual(w.changes().map(change => change.kind === 'trash' ? change.notes.map(note => [note.noteId, note.draft?.title, note.sent?.title]) : change), [[['n1', '둘', '하나']]])
  assert.equal(w.draft(), null); assert.equal(w.rows(), 0); assert.equal(ui().noteId, null); assert.deepEqual(w.asked, [], 'no question: it can be brought back')
  // As the change is sent (session.ts): the save ends first.
  w.server.online = false; await w.saves.stop('n1'); w.server.online = true; w.server.gone = true; e.editor.end(); await settle(); await w.saves.resume(); await settle()
  assert.equal(w.server.made, null); assert.deepEqual([w.server.sent, w.toasts, w.changes().length], [[], [], 1]); await w.end()
})

test('#360 words taken back while a save waits: what went later by itself does not come back over them', async () => {
  const w = world(), e = w.edit(); await settle(); e.enter(); await settle(); w.server.after = async () => { w.server.online = false; throw new NoteTextSaveFailure('unknown') }
  e.type('지울 말'); blur(); await settle(); assert.match(e.line(), /저장하지 않은 변경이 있어요/); e.type('메모'); await pause(450); await settle()
  w.server.after = async () => {}; w.server.online = true; w.show(); await settle(); assert.equal(e.title().props.value, '메모'); assert.deepEqual([w.server.title, w.rows()], ['메모', 0]); assert.doesNotMatch(e.editor.text, bar)
  w.show(); await settle(); assert.equal(e.line(), ''); e.editor.end(); await w.end()
})

test('#360 a save the server refuses is said once, not each time the window goes behind; asked for by hand, it is said again', async () => {
  const w = world(), e = w.edit(); await settle(); w.server.before = async () => { throw new NoteTextSaveFailure('refused', true) }
  e.type('하나'); blur(); await settle(); blur(); await settle(); assert.deepEqual(w.toasts, ['노트를 저장하지 못했어요.']); e.save(); await settle(); assert.equal(w.toasts.length, 2)
  assert.equal(w.draft()?.title, '하나'); assert.equal(w.rows(), 0); e.editor.end(); await w.end()
})

test('#360 what is asked for as the note closes is answered under the lock and after another account is chosen', () => {
  const main = readFileSync('src/main/index.ts', 'utf8')
  assert.match(main, /handle\('save-note-edit-draft', \(uid, raw\) => noteAccount\(uid\)\.saveNoteEditDraft\(noteEditDraftWrite\(raw\)\), true\)/)
  assert.match(main, /handle\('save-space-note-text', \(uid, noteId\) => noteAccount\(uid\)\.noteTextSaves\.save\(identifier\(noteId\)\), true\)/)
  assert.doesNotMatch(readFileSync('src/main/accounts/session.ts', 'utf8'), /noteTextSaves?\.pause\(\)/)
})

test('#1148 a note among those still being read is not said to be gone: its words are written and saved, and the list is not opened again for it', async () => {
  const w = world(); let opened = 0; await settle()
  Object.assign((globalThis.window as unknown as { morse: object }).morse, { closeSpaceNotes: async () => {}, openSpaceNotes: async () => { opened++ } })
  controller.openNote('n1'); const e = w.edit(); await settle(); e.type('뒤쪽 노트'); w.show(null, undefined, 'loading'); await settle()
  assert.doesNotMatch(e.editor.text, /찾을 수 없어요/); assert.equal(e.title().props.value, '뒤쪽 노트'); w.show(); blur(); await settle(); await settle()
  assert.deepEqual(w.server.sent, ['뒤쪽 노트|하나']); assert.equal(opened, 0)
  w.show(null, undefined, 'none'); await settle(); assert.match(e.editor.text, /찾을 수 없어요/); e.editor.end(); await w.end()
})

test('#1148 deleted on a phone while I write: my words go on in a new note, the field stays, and the new one takes its place where the caret was', async () => {
  const w = world(); await settle(); controller.openNote('n1'); const e = w.edit(); await settle(); e.enter(); e.type('내가 쓰던 것'); await settle()
  w.server.gone = true; w.show(null, undefined, 'none'); assert.doesNotMatch(e.editor.text, /찾을 수 없어요/); await settle(); await settle()
  assert.deepEqual([w.server.made?.title, w.server.made?.body], ['내가 쓰던 것', '하나']); assert.deepEqual(w.server.sent, []); assert.equal(e.title().props.value, '내가 쓰던 것'); assert.doesNotMatch(e.editor.text, /찾을 수 없어요/); assert.equal(ui().noteId, 'n1')
  // Typed before the list has it: into the new one.
  e.type('내가 쓰던 것 더'); await pause(450); await settle(); const id = w.server.made!.id
  w.show({ version: '40:0', title: '내가 쓰던 것', body: '하나' }, undefined, 'none', id); await settle(); assert.equal(ui().noteId, id)
  e.editor.end(); await settle(); await settle(); assert.equal(w.server.made?.title, '내가 쓰던 것 더'); assert.equal(w.rows(), 0); assert.deepEqual(w.toasts, []); await w.end()
})

test('#1148 deleted on a phone with nothing of mine in it: it is said to be gone, and no note is made', async () => {
  const w = world(), e = w.edit(); await settle(); w.server.gone = true; w.show(null, undefined, 'none'); await settle()
  assert.match(e.editor.text, /찾을 수 없어요/); e.editor.end(); await settle(); assert.equal(w.server.made, null); await w.end()
})

test('#1148 deleted here: what is typed while it goes is not made a note', async () => {
  const w = world(), e = w.edit(); await settle(); e.enter(); await settle(); e.type('지울 노트'); await settle(); let asked = 0
  Object.assign((globalThis.window as unknown as { morse: object }).morse, { changeNotes: (_uid: string, change: NoteChange) => { asked++; executeNoteChange(w.db, { kind: 'note-change-add', change }, uid); w.server.gone = true; return new Promise(() => {}) } })
  e.choose('노트 삭제'); await settle(); await settle(); assert.equal(asked, 1); e.type('지우는 사이에 친 글'); w.show(null, undefined, 'none'); blur(); await settle(); e.editor.end(); await settle(); await settle()
  assert.equal(w.server.made, null); assert.equal(w.rows(), 0); await w.end()
})

// The two ways a note could be lost that the review asked to be shown first (12-25 11:36:13): the app gone before it was sent, and two devices at once.
test('#360 the app is gone before the words were sent: they are on this device, and go when the note is opened again', async () => {
  const w = world(), e = w.edit(); await settle(); e.enter(); await settle(); e.type('꺼지기 전'); await pause(450); await settle(); assert.deepEqual(w.server.sent, [])
  // Killed: nothing of the editor or of the saves runs any more.
  const disk = w.db.serialize(); e.editor.end(); await w.end()
  // Not opened again: it goes at the next start by itself, as on both phones — or it would be on this computer only, for as long as nobody opens it.
  const start = world(undefined, disk); await start.saves.resume(); assert.deepEqual(start.server.sent, ['꺼지기 전|하나']); assert.equal(start.rows(), 0); assert.equal(start.draft()?.baseVersion, '6:0'); await start.end()
  const old = world({ title: '메모', body: '전화기에서', at: 9 }, disk); await old.saves.resume(); assert.deepEqual(old.server.sent, []); assert.equal(old.server.body, '전화기에서'); assert.equal(old.draft()?.title, '꺼지기 전'); await old.end()
  const later = world(undefined, disk), again = later.edit(); await settle(); assert.equal(again.title().props.value, '꺼지기 전'); assert.doesNotMatch(again.editor.text, bar)
  blur(); await settle(); assert.deepEqual(later.server.sent, ['꺼지기 전|하나']); again.editor.end(); await later.end()
  // A phone wrote it meanwhile: asked, and neither text is gone.
  const other = world({ title: '메모', body: '전화기에서', at: 9 }, disk), asks = other.edit(); await settle(); assert.match(asks.editor.text, bar); assert.equal(asks.title().props.value, '꺼지기 전')
  blur(); await settle(); assert.deepEqual(other.server.sent, []); assert.equal(other.draft()?.title, '꺼지기 전'); assert.equal(other.server.body, '전화기에서'); asks.editor.end(); await settle(); assert.deepEqual(other.server.sent, []); await other.end()
})

test('#360 killed while the save was on its way: it is not known whether it went, and it is there once', async () => {
  for (const went of [true, false]) {
    const w = world(), e = w.edit(); await settle(); w.server[went ? 'after' : 'before'] = () => new Promise(() => {}); e.type('보내던 글'); blur(); await settle(); assert.equal(w.rows(), 1)
    const disk = w.db.serialize(), then = w.now(); e.editor.end(); inside = false
    const later = world({ ...then, at: Number(then.version.split(':')[0]) }, disk); await later.saves.resume(); assert.equal(later.server.title, '보내던 글'); assert.equal(later.server.sent.length, went ? 0 : 1); assert.equal(later.rows(), 0); later.show()
    const again = later.edit(); await settle(); assert.equal(again.title().props.value, '보내던 글'); assert.doesNotMatch(again.editor.text, bar); blur(); await settle(); assert.equal(later.server.sent.length, went ? 0 : 1); again.editor.end(); await later.end()
  }
})

test('#360 written on two devices at once: what the phone wrote stays there, mine stays here and is asked about, and nothing goes until it is answered', async () => {
  const w = world(), e = w.edit(); await settle(); e.enter(); await settle(); e.type('내 제목')
  // The phone's words are on the server; the list has not brought them yet.
  w.phone('전화기에서'); blur(); await settle(); assert.deepEqual(w.server.sent, []); assert.equal(w.server.body, '전화기에서'); w.show(); await settle()
  assert.match(e.editor.text, bar); assert.equal(e.title().props.value, '내 제목'); assert.equal(w.draft()?.title, '내 제목')
  e.type('내 제목 둘'); blur(); await pause(450); await settle(); await w.saves.resume(); assert.deepEqual(w.server.sent, []); assert.equal(w.server.body, '전화기에서'); assert.equal(w.draft()?.title, '내 제목 둘')
  // Left and opened again, it is asked still.
  e.editor.end(); await settle(); assert.deepEqual(w.server.sent, []); const again = w.edit(); await settle(); assert.match(again.editor.text, bar)
  again.press('내 편집 유지'); await settle(); blur(); await settle(); assert.deepEqual(w.server.sent, ['내 제목 둘|하나']); assert.doesNotMatch(again.editor.text, bar); again.editor.end(); await w.end()
})

test('#360 the connection comes back while I write: what is on this device goes then, and neither the list bringing it nor the words after it ask anything', async () => {
  const w = world(), e = w.edit(); await settle(); e.enter(); await settle(); e.type('하나'); await pause(450); await settle(); assert.deepEqual(w.server.sent, [])
  await w.saves.resume(); assert.deepEqual(w.server.sent, ['하나|하나']); w.show(); await settle(); assert.doesNotMatch(e.editor.text, bar); assert.equal(e.title().props.value, '하나')
  // Typed on before the list brought it.
  e.type('하나 둘'); await pause(450); await settle(); await w.saves.resume(); e.type('하나 둘 셋'); w.show(); await settle(); assert.doesNotMatch(e.editor.text, bar); assert.equal(e.title().props.value, '하나 둘 셋')
  blur(); await settle(); assert.equal(w.server.sent.at(-1), '하나 둘 셋|하나'); assert.equal(w.rows(), 0); assert.deepEqual(w.toasts, []); e.editor.end(); await settle(); await w.end()
})

test('#360 words main sent by itself and that were then deleted do not come back with the list; what a phone wrote does', async () => {
  // Taken back just now, and already on this device.
  for (const wait of [0, 450]) {
    const w = world(), e = w.edit(); await settle(); e.enter(); await settle(); e.type('메모 덧'); await pause(450); await settle()
    await w.saves.resume(); assert.equal(w.server.title, '메모 덧'); e.type('메모'); await pause(wait); await settle(); w.show(); await settle()
    assert.equal(e.title().props.value, '메모'); assert.equal(w.server.title, '메모', 'and that goes too'); w.show(); await settle(); assert.equal(e.title().props.value, '메모'); assert.doesNotMatch(e.editor.text, bar); assert.equal(w.rows(), 0); e.editor.end(); await w.end()
  }
  const w = world(), e = w.edit(); await settle(); e.enter(); await settle(); e.type('메모 덧'); await pause(450); e.type('메모'); await pause(450); await settle()
  w.phone('전화기에서'); w.show(); await settle(); assert.equal(e.text(), '전화기에서'); assert.deepEqual(w.server.sent, []); assert.doesNotMatch(e.editor.text, bar); e.editor.end(); await w.end()
})

test('#360 a box pressed twice while the first press has no answer: another note opened meanwhile does not lose the second', async () => {
  for (const went of [true, false]) {
    const w = world({ title: '장', body: '- [ ] 우유' }), e = w.edit(); await settle(); w.server[went ? 'after' : 'before'] = async () => { w.server.online = false; throw new NoteTextSaveFailure('unknown') }
    const press = async (): Promise<void> => { e.check(e.text().indexOf('우유') - 3); await settle() }
    await press(); await press(); assert.equal(e.text(), '- [ ] 우유'); e.editor.end(); await settle()
    executeNoteEditDraft(w.db, { kind: 'note-edit-draft-seed', target: { noteId: 'n2' }, revision: randomUUID(), draft: { baseVersion: '1:0', baseTitle: '', baseBody: '', title: '', body: '' } }, uid)
    // Asked for again itself, before it is known how the first ended.
    executeNoteEditDraft(w.db, { kind: 'note-edit-draft-seed', target: { noteId: 'n1' }, revision: randomUUID(), draft: { baseVersion: '9:0', baseTitle: '장', baseBody: '- [x] 우유', title: '장', body: '- [x] 우유' } }, uid)
    w.server.after = w.server.before = async () => {}; w.server.online = true; await w.saves.resume(); await settle(); assert.deepEqual([w.server.body, w.rows()], ['- [ ] 우유', 0], String(went)); await w.end()
  }
})
