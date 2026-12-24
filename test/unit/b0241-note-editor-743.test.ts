import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as React from 'react'
import Database from 'better-sqlite3-multiple-ciphers'
import './b384-dom-stub'
import { SpaceNotesReader } from '../../src/main/accounts/space-notes'
import { NoteTextSave } from '../../src/main/accounts/space-note-text-save'
import { executeNoteEditDraft } from '../../src/main/storage/space-note-edit-drafts'
import { executeNoteTextSave } from '../../src/main/storage/space-note-text-save-table'
import { noteEditDraftStart } from '../../src/shared/space-note-edit-drafts'
import { desktop } from '../../src/renderer/src/app/store'
import { controller } from '../../src/renderer/src/app/ui'
import { popupMenu, type MenuEntry } from '../../src/renderer/src/ui/popup-menu'
import { adoptNotesRequest } from '../../src/renderer/src/notes/notes-state'
import { NoteEditor } from '../../src/renderer/src/notes/note-editor'

// #743 (review 12-24): the note editor over the real store, the real save and the real note list, whose rows the test gives. The component runs
// here as React would run it.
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
      for (const each of flat(tree)) if (each.type === 'section' && each.props.ref) (each.props.ref as { current: unknown }).current = { contains: () => inside }
      const runs = waiting; waiting = []; for (const run of runs) run()
    } while (again)
    busy = false
  }
  render()
  return { get all() { return flat(tree) }, get text() { return wrote(tree) }, end() { gone = true; for (const each of slots) each.end?.() } }
}

const uid = 'me', settle = async (): Promise<void> => { for (let i = 0; i < 40; i++) await new Promise(resolve => setImmediate(resolve)) }
let revision = 0
function world() {
  const db = new Database(':memory:'), worker = readFileSync('src/main/storage/delivery-worker.ts', 'utf8')
  for (const name of ['space_note_edit_drafts', 'space_note_text_saves', 'space_note_removals']) db.exec(new RegExp(`CREATE TABLE IF NOT EXISTS ${name}\\s*\\([\\s\\S]*?\\)\\s*(?:STRICT|WITHOUT ROWID)?\\s*;`).exec(worker)![0])
  const requestId = randomUUID(), note = (version: string, body: string) => ({ id: 'n1', version, title: '메모', body, preview: body, created: null, updated: { seconds: Number(version.split(':')[0]), nanoseconds: 0, id: 'n1' }, pinned: false })
  const notes = new SpaceNotesReader(uid, { signal: new AbortController().signal } as never, () => true, () => {}), list = notes as unknown as Record<string, unknown>
  list.owner = { requestId, abort: new AbortController(), reader: { close() {} } }
  const server = { put: async (): Promise<string> => '9:0', puts: 0, get: (): unknown => null }
  const saves: NoteTextSave = new NoteTextSave(uid, { signal: new AbortController().signal, authorize: async () => { throw new Error('unused') } } as never, () => {},
    (async (command: never, validate: () => void) => { validate(); return executeNoteTextSave(db, command, uid) }) as never, () => { publish() },
    () => ({ getDocument: async () => server.get(), saveSpaceNoteText: (_uid: string, _request: unknown, signal: AbortSignal) => { server.puts++; return Promise.race([server.put(), new Promise((_, reject) => { signal.addEventListener('abort', () => { reject(signal.reason) }, { once: true }) })]) }, close: () => {} }) as never)
  const publish = (): void => { desktop.replace({ revision: ++revision, activeAccountUid: uid, dialogs: [], contacts: { items: [] }, preferences: {}, channelOperations: [], spaceNotes: notes.snapshot, noteTextSave: saves.snapshot } as never) }
  // The list as main has it: `null` while its line is away.
  const show = (row: ReturnType<typeof note> | null): void => { list.notes = new Map(row ? [[row.id, row]] : []); list.selectedId = row ? row.id : null; list.value = { ...(list.value as object), requestId, status: row ? 'ready' : 'loading', rows: row ? [row] : [] }; publish() }
  const toasts: string[] = []; let menu: MenuEntry[] = []
  ;(controller as unknown as { toast(text: string): void }).toast = text => { if (text) toasts.push(text) }
  // Every question is answered yes.
  const asked: string[] = []
  ;(controller as unknown as { showLayer(draw: (close: () => void) => unknown): void }).showLayer = draw => { const box = flat(draw(() => {}))[0]!; asked.push(String(box.props.title)); const buttons = flat(box.props.buttons); (buttons.at(-1)!.props.onClick as () => void)() }
  popupMenu.open = (_point, entries) => { menu = entries }
  Object.assign(globalThis.window, { morse: {
    selectSpaceNote: async () => {}, readNoteEditDraft: async (_uid: string, target: { noteId: string }) => executeNoteEditDraft(db, { kind: 'note-edit-draft-read', target }),
    startNoteEditDraft: async (_uid: string, raw: unknown) => { const target = noteEditDraftStart(raw); return executeNoteEditDraft(db, { kind: 'note-edit-draft-seed', target: { noteId: target.noteId }, draft: notes.editDraftSource(target), revision: randomUUID() }) },
    saveNoteEditDraft: async (_uid: string, request: never) => executeNoteEditDraft(db, { kind: 'note-edit-draft-write', request }),
    refreshNoteTextSave: () => saves.refresh(), prepareNoteTextSave: (_uid: string, input: never) => saves.prepare(input), noteTextSaveAction: (_uid: string, action: never) => saves.action(action)
  } })
  adoptNotesRequest(uid, requestId)
  const draft = () => (executeNoteEditDraft(db, { kind: 'note-edit-draft-read', target: { noteId: 'n1' } }) as { draft: { baseVersion: string; body: string } | null }).draft
  const edit = () => { const editor = mount(NoteEditor, { accountUid: uid, noteId: 'n1', oneColumn: false, leftmost: false }), field = () => editor.all.find(each => each.type === 'textarea')!, title = () => editor.all.find(each => each.props.className === 'note-editor-title')!
    return { editor, field, title, enter: () => { inside = true; (title().props.onFocus as () => void)() }, type: (value: string) => { (title().props.onChange as (event: unknown) => void)({ target: { value } }) },
      save: () => { (editor.all.find(each => each.props.className === 'button flat' && wrote(each) === '저장')!.props.onClick as () => void)() },
      choose: (label: string) => { (editor.all.find(each => each.props['aria-label'] === '노트 메뉴')!.props.onClick as (event: unknown) => void)({ clientX: 1, clientY: 1, detail: 1, currentTarget: { getBoundingClientRect: () => ({ left: 0, top: 0, right: 1, bottom: 1, width: 1, height: 1 }) } })
        const entry = menu.find(each => each && typeof each === 'object' && 'label' in each && each.label === label); assert.ok(entry, label); (entry as { onSelect(): void }).onSelect() } } }
  return { db, note, show, saves, server, draft, edit, toasts, asked, end: async () => { inside = false; await saves.close(); db.close() } }
}
const pause = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms))

test('#743 after ⌘S with the caret still there, what is typed with the line gone is kept, over the note as saved', async () => {
  const w = world(); await w.saves.refresh(); w.show(w.note('5:0', '하나')); const e = w.edit(); await settle()
  e.enter(); await settle(); e.type('제목 하나'); await settle(); e.save(); await settle(); await settle()
  assert.equal(w.server.puts, 1); w.show({ ...w.note('9:0', '하나'), title: '제목 하나' }); await settle()
  assert.equal(w.draft()?.baseVersion, '9:0', 'a draft is open for what comes next')
  w.show(null); e.type('제목 하나 둘'); await pause(450); await settle()
  assert.equal((w.draft() as unknown as { title: string }).title, '제목 하나 둘'); assert.ok(!w.toasts.some(text => /못했습니다|다시/.test(text)), String(w.toasts))
  // Changed on the phone meanwhile: asked about, not written over.
  w.show({ ...w.note('12:0', '전화기에서'), title: '제목 하나' }); await settle()
  assert.equal(w.draft()?.baseVersion, '9:0'); assert.match(e.editor.text, /다른 곳에서 이 노트가 바뀌었습니다/)
  assert.equal(e.editor.all.find(each => each.props.className === 'button flat' && wrote(each) === '저장')!.props.disabled, true); e.editor.end(); await w.end()
})

test('#743 words typed before any draft was open stand on the note they were typed on', async () => {
  const w = world(); await w.saves.refresh(); w.show(w.note('5:0', '하나')); const e = w.edit(); await settle()
  w.show(null); e.type('줄 없이'); w.show(w.note('7:0', '전화기에서')); await pause(450); await settle()
  assert.equal(w.draft()?.baseVersion, '5:0'); assert.match(e.editor.text, /다른 곳에서 이 노트가 바뀌었습니다/); e.editor.end(); await w.end()
})

test('#743 «변경 버리기» while the save is on its way stops the save too', async () => {
  const w = world(); await w.saves.refresh(); w.show(w.note('5:0', '하나')); w.server.put = () => new Promise(() => {}); const e = w.edit(); await settle()
  e.enter(); await settle(); e.type('버릴 제목'); await settle(); e.save(); await settle()
  assert.equal(w.saves.snapshot.pending?.state, 'submitted'); inside = false
  e.choose('변경 버리기'); await settle(); await settle()
  assert.deepEqual(w.asked, ['변경 버리기', '보내기 취소']); assert.equal(w.saves.snapshot.pending, null); assert.equal(w.draft(), null); assert.equal(e.title().props.value, '메모')
  w.saves.resume(); await settle(); assert.equal(w.server.puts, 1, 'nothing goes again'); e.editor.end(); await w.end()
})

test('#743 a base from the window is asked for whole, and only where the list has none', () => {
  const at = { noteId: 'n1', requestId: 'r1', version: '5:0' }
  assert.deepEqual(noteEditDraftStart({ ...at, base: { title: 'a', body: 'b' } }), { ...at, base: { title: 'a', body: 'b' } }); assert.deepEqual(noteEditDraftStart(at), at)
  assert.throws(() => noteEditDraftStart({ ...at, base: { title: 'a' } })); assert.throws(() => noteEditDraftStart({ ...at, base: { title: 'x'.repeat(201), body: '' } }))
})
