import { randomUUID } from 'node:crypto'
import { searchFold } from '../../shared/search'
import type { NotePageSearch, NotePageSearchResult } from '../../shared/space-note-search'
import type { NoteEditDraftStart, NoteEditDraft } from '../../shared/space-note-edit-drafts'
import { NotePinEditor } from './space-note-pin'
import type { NotePinRequest } from '../../shared/space-note-pin'
import { notesListPreview, type NotesListPreview, type SpaceNoteDetail, type SpaceNoteRow, type SpaceNoteSelection, type SpaceNotesSnapshot } from '../../shared/space-notes'
import { comparePosition, positionMilliseconds } from '../../shared/model'
import { noteTrashLeft, sortFolders, type NoteFolder, type NotesState, type TrashedNote } from '../../shared/note-changes'
import { identifier } from '../../shared/validation'
import { FirestoreReader, type ReadCredentials } from '../network/firestore-rpc'
import { childId, documents, documentVersion, timestamp, type FirestoreDocument } from '../network/firestore-values'
import { tr } from '../../shared/i18n'
// Notes format (contracts/notes-format.md §3-3): the row's line without the note's marks.
import { notePreview } from '../../shared/notes-markdown'
const empty = (): SpaceNotesSnapshot => ({ revision: null, requestId: null, status: 'idle', message: '', rest: 'none', rows: [], shelf: false, folders: [], trash: null, selected: null })
export function noteFromDocument(doc: FirestoreDocument, uid: string, collection = 'spaceNotes', changed = doc.fields.updatedAt?.timestampValue): SpaceNoteDetail {
  const id = identifier(childId(doc.name, `${documents}/users/${uid}/${collection}`)), f = doc.fields
  const title = f.title?.stringValue, body = f.body?.stringValue
  if (typeof title !== 'string' || title.length > 200 || typeof body !== 'string' || body.length > 120000 || !changed) throw new Error('Unsupported note document')
  const updated = timestamp(changed, id)
  let created: SpaceNoteRow['created'] = null
  try { if (f.createdAt?.timestampValue) created = timestamp(f.createdAt.timestampValue, id) } catch { /* Do not replace missing/invalid original dates with now. */ }
  const pinned = f.isPinned === undefined ? false : typeof f.isPinned.booleanValue === 'boolean' ? f.isPinned.booleanValue : null
  const folderId = typeof f.folderId?.stringValue === 'string' && f.folderId.stringValue ? f.folderId.stringValue : null
  return { id, version: documentVersion(doc), title, body, preview: notePreview(body), created, updated, pinned, folderId }
}
export function trashedNoteFromDocument(doc: FirestoreDocument, uid: string): TrashedNote & { body: string } {
  const deleted = doc.fields.deletedAt?.timestampValue, note = noteFromDocument(doc, uid, 'spaceNotesTrash', doc.fields.updatedAt?.timestampValue ?? deleted)
  return { ...note, deletedAt: deleted ? positionMilliseconds(timestamp(deleted, note.id)) : null }
}
export function noteFolderFromDocument(doc: FirestoreDocument, uid: string): NoteFolder {
  const id = identifier(childId(doc.name, `${documents}/users/${uid}/noteFolders`)), name = doc.fields.name?.stringValue, order = Number(doc.fields.order?.integerValue ?? doc.fields.order?.doubleValue)
  if (typeof name !== 'string' || !name.trim() || !Number.isFinite(order)) throw new Error('Unsupported note folder')
  return { id, name, order }
}
// #1148 (contracts/1148-notes-like-memo.md §7-4): the newest come first, and the row in the chat list needs no more; the rest is read once the notes are opened.
const firstCount = 50, wholeCount = 5000, wholeBytes = 64 * 1024 * 1024, folderCount = 500, trashCount = 1000
interface Owner { requestId: string; abort: AbortController; reader: FirestoreReader; first: AbortController; opened: boolean; whole: AbortController | null; folders: AbortController | null }
export class SpaceNotesReader {
  private closed = false
  private owner: Owner | null = null
  private value = empty()
  private notes = new Map<string, SpaceNoteDetail>()
  private selectedId: string | null = null
  private folders: NoteFolder[] = []
  // note_shelf as it was told last: the folders and «최근 삭제된 노트» are read and shown while it is on.
  private shelf = false
  // The deleted ones, while their screen is open.
  private trash: { abort: AbortController; status: 'loading' | 'ready' | 'error'; rows: (TrashedNote & { body: string })[] } | null = null
  private remoteDocs = new Map<string, FirestoreDocument>()
  // A document read once is not read again because another changed.
  private readonly parsed = new WeakMap<FirestoreDocument, SpaceNoteDetail | null>()
  readonly pin: NotePinEditor
  constructor(private readonly uid: string, private readonly auth: ReadCredentials, private readonly allowed: () => boolean, private readonly changed: () => void,
    // What was done to the notes here and the server has not taken yet (note-changes.ts).
    private readonly changes: { over(state: NotesState): NotesState; seen(state: NotesState): void; words(noteId: string): { title: string; body: string } | null } = { over: state => state, seen: () => {}, words: () => null },
    private readonly shelfOn: () => Promise<boolean> = async () => true) { this.pin = new NotePinEditor(uid, auth, (request, exact) => this.pinSource(request, exact)) }
  get snapshot(): SpaceNotesSnapshot {
    if (this.closed || this.auth.signal.aborted || !this.allowed()) return empty()
    const copy = <T extends SpaceNoteRow>(row: T): T => ({ ...row, updated: { ...row.updated }, created: row.created ? { ...row.created } : null })
    const selected = this.value.status === 'ready' && this.selectedId ? this.notes.get(this.selectedId) : null
    const { rows, folders, trash } = this.changes.over(this.state()), now = Date.now()
    return { ...this.value, rows: rows.map(copy), shelf: this.shelf, folders: this.shelf ? folders.map(folder => ({ ...folder })) : [], selected: selected ? copy(selected) : null,
      trash: this.shelf && this.trash ? { status: this.trash.status, rows: trash.filter(row => noteTrashLeft(row.deletedAt, now) > 0).map(copy) } : null }
  }
  private state(): NotesState { return { rows: this.value.rows, folders: this.folders, trash: (this.trash?.rows ?? []).map(({ body: _body, ...row }) => row) } }
  // A note of the list shown, at the version shown.
  private listed(target: NoteEditDraftStart) {
    const note = this.notes.get(target.noteId)
    if (this.closed || this.auth.signal.aborted || !this.allowed() || !this.owner || this.owner.abort.signal.aborted || this.owner.requestId !== target.requestId || this.value.status !== 'ready' || !note || !note.version || note.version !== target.version) throw new Error(tr('현재 노트 원문에서 편집을 다시 시작해 주세요.'))
    return { ...note, version: note.version }
  }
  // Not the list's note at that version any more (away, or changed elsewhere): the words stay over the note they were typed on. Its version goes with
  // the save as its condition, so a base that is not the server's only has the save refused and the person asked.
  editDraftSource(target: NoteEditDraftStart): NoteEditDraft {
    if (target.base && (this.value.status !== 'ready' || this.selectedId !== target.noteId || this.notes.get(target.noteId)?.version !== target.version)) {
      if (this.closed || this.auth.signal.aborted || !this.allowed()) throw new Error(tr('현재 계정 연결과 잠금을 확인해 주세요.'))
      return { baseVersion: target.version, baseTitle: target.base.title, baseBody: target.base.body, title: target.base.title, body: target.base.body }
    }
    if (this.selectedId !== target.noteId) throw new Error(tr('현재 노트 원문에서 편집을 다시 시작해 주세요.'))
    const note = this.listed(target)
    return { baseVersion: note.version, baseTitle: note.title, baseBody: note.body, title: note.title, body: note.body }
  }
  private pinSource(request: NotePinRequest, exact: boolean): FirestoreDocument {
    const note = this.notes.get(request.noteId), doc = this.remoteDocs.get(request.noteId)
    if (this.closed || this.auth.signal.aborted || !this.allowed() || !this.owner || this.owner.abort.signal.aborted || this.owner.requestId !== request.requestId || this.value.status !== 'ready' || !note || !doc || !doc.updateTime || !note.version || (exact && (note.version !== request.version || note.pinned !== request.pinned))) throw new Error(tr('현재 노트와 고정 정보를 다시 확인해 주세요.'))
    return doc
  }
  private publish(): void { this.pin.prune(); if (!this.closed) this.changed(); this.answer() }
  pause(): void { const owner = this.owner; this.owner = null; owner?.abort.abort(); owner?.reader.close(); if (owner) this.pin.dismiss(owner.requestId); else this.pin.pause(); this.remoteDocs.clear(); this.notes.clear(); this.folders = []; this.trash = null; this.selectedId = null; this.value = empty(); this.publish() }
  // #479: the list stays live when the notes tab is left (its rows and listen), as tdesktop's lists live in Data::Session
  // for the session (Dialogs::MainList, data_session.h) — only the pin editor's request and the selection go.
  // The lock and the account leaving the window close it (pause).
  dismiss(requestId: string): void {
    const owner = this.owner
    if (owner?.requestId !== requestId) return
    if (!this.live(owner)) { this.pause(); return }
    this.pin.dismiss(requestId); this.selectedId = null; this.closeTrash()
  }
  private closeTrash(): void { this.trash?.abort.abort(); this.trash = null }
  // «최근 삭제된 노트» (contracts/1148-notes-like-memo.md §4): read only while it is on the screen.
  showTrash(requestId: string, open: boolean): void {
    const owner = this.owner
    if (owner?.requestId !== requestId || !this.live(owner)) return
    this.closeTrash()
    if (!open || !this.shelf) { this.publish(); return }
    const trash: NonNullable<SpaceNotesReader['trash']> = { abort: new AbortController(), status: 'loading', rows: [] }, current = (): boolean => !this.closed && this.trash === trash && this.allowed()
    this.trash = trash
    owner.reader.watch({ query: { parent: `${documents}/users/${this.uid}`, structuredQuery: { from: [{ collectionId: 'spaceNotesTrash' }], orderBy: [{ field: { fieldPath: 'deletedAt' }, direction: 'DESCENDING' }], limit: { value: trashCount } } } }, AbortSignal.any([owner.abort.signal, trash.abort.signal]), {
      snapshot: docs => {
        if (!current()) return
        trash.status = 'ready'; trash.rows = [...docs.values()].flatMap(doc => { try { return [trashedNoteFromDocument(doc, this.uid)] } catch { return [] } }).sort((a, b) => (b.deletedAt ?? Infinity) - (a.deletedAt ?? Infinity) || (a.id < b.id ? -1 : 1))
        this.changes.seen(this.state()); this.publish()
      },
      reconnecting: () => {},
      state: state => { if (state === 'error' && current()) { trash.status = 'error'; this.publish() } }
    }, trashCount, wholeBytes)
    this.publish()
  }
  // What a note says: a deleted one for its own window (also of one the server has not taken yet), one of the list to share it.
  trashedRow(noteId: string): SpaceNoteRow | null {
    const back = this.snapshot.trash?.rows.find(row => row.id === noteId)
    if (!back) return null
    const { deletedAt: _deletedAt, ...row } = back
    return row
  }
  noteText(noteId: string): { title: string; body: string } | null {
    if (this.closed || this.auth.signal.aborted || !this.allowed()) throw new Error(tr('현재 계정 연결과 잠금을 확인해 주세요.'))
    const note = this.changes.words(noteId) ?? this.trash?.rows.find(row => row.id === noteId) ?? this.notes.get(noteId)
    return note ? { title: note.title, body: note.body } : null
  }
  private live(owner: Owner): boolean { return !owner.abort.signal.aborted && (this.value.status === 'ready' || this.value.status === 'loading') }
  // SR14 #3: the account left the window, whose own close is refused now for an account no longer active; #479: the kept
  // list goes too.
  leaveWindow(): void { this.pause() }
  select(request: SpaceNoteSelection): void {
    if (this.closed || this.auth.signal.aborted || !this.allowed() || !this.owner || this.owner.abort.signal.aborted || this.owner.requestId !== request.requestId || this.value.status !== 'ready') throw new Error(tr('현재 노트 목록을 다시 불러와 주세요.'))
    const note = request.noteId ? this.notes.get(request.noteId) : null
    if (request.noteId && (!note || note.version !== request.version)) throw new Error(tr('노트가 변경되었습니다. 최신 목록에서 다시 선택해 주세요.'))
    this.selectedId = request.noteId; this.publish()
  }
  search(request: NotePageSearch): NotePageSearchResult {
    if (this.closed || this.auth.signal.aborted || !this.allowed() || !this.owner || this.owner.abort.signal.aborted || this.owner.requestId !== request.requestId || this.value.status !== 'ready' || this.value.revision !== request.revision) throw new Error(tr('노트 페이지가 변경되었습니다. 현재 페이지에서 다시 검색해 주세요.'))
    const query = searchFold(request.query), hits: NotePageSearchResult['hits'] = []
    for (const row of this.value.rows) {
      const note = this.notes.get(row.id)
      if (!note || note.version !== row.version) throw new Error('Current note source mismatch')
      if (searchFold(note.title).includes(query)) hits.push({ id: note.id, version: note.version, field: 'title' })
      else if (searchFold(note.body).includes(query)) hits.push({ id: note.id, version: note.version, field: 'body' })
    }
    return { ...request, scanned: this.notes.size, hits }
  }
  // #479: a list still live is taken over under the new request and shown at once — no new reader, no spinner.
  open(requestId: string): void {
    const owner = this.owner
    if (owner && owner.requestId !== requestId && this.live(owner) && !this.closed && !this.auth.signal.aborted && this.allowed()) {
      this.pin.dismiss(owner.requestId); owner.requestId = requestId; this.pin.open(requestId); this.selectedId = null; owner.opened = true; this.askShelf(owner)
      this.value = { ...this.value, requestId }
      this.readRest(owner); this.publish(); return
    }
    this.start(requestId, true)
  }
  // B503 (iOS MorseNotesListPreview.refreshFromServer): the chat list's notes row, read once when the list shows and
  // when the notes screen closes — and of the newest notes the first in the notes' own order.
  // #1149: it is the notes' first page itself, opened ahead and kept (#479), so the notes tab stands ready when it is pressed; no read of its own beside it.
  async listPreview(): Promise<NotesListPreview | null> {
    if (this.closed || this.auth.signal.aborted || !this.allowed()) throw new Error(tr('현재 계정 연결과 잠금을 확인해 주세요.'))
    if (!this.owner || !this.live(this.owner)) this.start(randomUUID(), false)
    const owner = this.owner
    if (owner) {
      while (this.owner === owner && this.value.status === 'loading') await new Promise<void>(resolve => { this.waiting.push(resolve) })
      if (this.owner !== owner) throw new Error(tr('현재 계정 연결과 잠금을 확인해 주세요.'))
      if (this.value.status === 'ready') return notesListPreview(this.changes.over(this.state()).rows)
    }
    return this.readPreview()
  }
  private waiting: (() => void)[] = []
  private answer(): void { const waiting = this.waiting; this.waiting = []; for (const resolve of waiting) resolve() }
  // The list could not be shown: the 24 newest are read for the row alone. A note this build cannot read is left out.
  private async readPreview(): Promise<NotesListPreview | null> {
    const reader = new FirestoreReader(this.auth)
    try {
      const rows = await reader.query(`${documents}/users/${this.uid}`, { from: [{ collectionId: 'spaceNotes' }],
        orderBy: [{ field: { fieldPath: 'updatedAt' }, direction: 'DESCENDING' }], limit: { value: 24 } }, this.auth.signal)
      if (rows.length > 24) throw new Error('Note preview limit exceeded')
      return notesListPreview(rows.flatMap(doc => { try { return [noteFromDocument(doc, this.uid)] } catch { return [] } }))
    } finally { reader.close() }
  }
  private start(requestId: string, opened: boolean): void {
    if (this.closed || this.auth.signal.aborted || !this.allowed()) throw new Error(tr('현재 계정 연결과 잠금을 확인해 주세요.'))
    this.pause()
    const owner: Owner = { requestId, abort: new AbortController(), reader: new FirestoreReader(this.auth), first: new AbortController(), opened, whole: null, folders: null }; this.owner = owner; this.pin.open(requestId)
    this.value = { ...empty(), requestId, status: 'loading', message: tr('본인 계정의 현재 노트 페이지를 불러오고 있습니다.') }
    this.listen(owner, false); if (opened) this.askShelf(owner)
    this.publish()
  }
  // The rest of the notes, for the list on the screen. All of them in one listen, which then stands for the first: a note taken out, pinned or put into a
  // folder elsewhere keeps its time, and only a listen that has it in it says so.
  private readRest(owner: Owner): void {
    if (!owner.opened || owner.whole || this.value.status !== 'ready' || this.value.rest === 'none') return
    owner.whole = new AbortController(); this.value = { ...this.value, rest: 'loading' }; this.listen(owner, true)
  }
  // Asked every time the notes are opened: what it said last stands until it answers.
  private askShelf(owner: Owner): void {
    if (this.shelf) this.listenFolders(owner)
    void this.shelfOn().catch(() => false).then(on => {
      if (this.closed || this.owner !== owner || owner.abort.signal.aborted || on === this.shelf) return
      this.shelf = on
      if (on) this.listenFolders(owner); else { owner.folders?.abort(); owner.folders = null; this.folders = []; this.closeTrash() }
      this.publish()
    })
  }
  private listenFolders(owner: Owner): void {
    if (owner.folders) return
    const mine = owner.folders = new AbortController(), signal = AbortSignal.any([owner.abort.signal, mine.signal])
    owner.reader.watch({ query: { parent: `${documents}/users/${this.uid}`, structuredQuery: { from: [{ collectionId: 'noteFolders' }] } } }, signal, {
      snapshot: docs => {
        if (this.closed || this.owner !== owner || signal.aborted || !this.allowed()) return
        this.folders = sortFolders([...docs.values()].flatMap(doc => { try { return [noteFolderFromDocument(doc, this.uid)] } catch { return [] } }))
        this.changes.seen(this.state()); this.publish()
      },
      // The folders shown stay while the line is away; the next answer takes their place.
      reconnecting: () => {}, state: () => {}
    }, folderCount, 1024 * 1024, undefined, { shared: true })
  }
  private listen(owner: Owner, whole: boolean): void {
    const mine = whole ? owner.whole! : owner.first, signal = AbortSignal.any([owner.abort.signal, mine.signal]), count = whole ? wholeCount : firstCount + 1
    const current = (): boolean => !this.closed && this.owner === owner && !signal.aborted && !this.auth.signal.aborted && this.allowed()
    owner.reader.watch({ query: { parent: `${documents}/users/${this.uid}`, structuredQuery: {
      from: [{ collectionId: 'spaceNotes' }], orderBy: [{ field: { fieldPath: 'updatedAt' }, direction: 'DESCENDING' }, { field: { fieldPath: '__name__' }, direction: 'DESCENDING' }], limit: { value: count }
    } } }, signal, {
      snapshot: rows => {
        if (!current()) return
        this.take(owner, rows, !whole && rows.size > firstCount); if (whole) owner.first.abort()
        this.changes.seen(this.state()); this.readRest(owner); this.publish()
      },
      // #1149: the line gone for a moment, the list, the note open and what is being written over it stay as they are, as the chat list's do; the next
      // answer takes their place. Without this every short drop emptied the notes under a spinner.
      reconnecting: () => {},
      state: state => {
        if (!current() || state === 'ready') return
        if (whole && !owner.first.signal.aborted) {
          // The newest stay; the rest is asked for again when the list is opened again.
          if (state === 'error') { mine.abort(); owner.whole = null; this.value = { ...this.value, rest: 'failed' }; this.publish() }
          return
        }
        this.remoteDocs.clear(); this.notes.clear(); this.selectedId = null
        this.value = { ...empty(), requestId: owner.requestId, status: state, message: state === 'loading' ? tr('노트 연결을 확인하고 있습니다.') : tr('노트를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.') }
        this.publish()
      }
    }, count, whole ? wholeBytes : 8 * 1024 * 1024, undefined, { shared: true })
  }
  private take(owner: Owner, rows: Map<string, FirestoreDocument>, more: boolean): void {
    this.notes = new Map(); this.remoteDocs = new Map()
    for (const doc of rows.values()) { const note = this.read(doc); if (note) { this.notes.set(note.id, note); this.remoteDocs.set(note.id, doc) } }
    if (this.selectedId && !this.notes.has(this.selectedId)) this.selectedId = null
    const visible = [...this.notes.values()].sort((a, b) => Number(b.pinned === true) - Number(a.pinned === true) || comparePosition(b.updated, a.updated))
    this.value = { ...this.value, requestId: owner.requestId, revision: randomUUID(), status: 'ready', rest: !more ? 'none' : this.value.rest === 'failed' ? 'failed' : 'loading', message: '', rows: visible.map(({ body: _body, ...row }) => row) }
  }
  // One this version cannot read is left out, and takes none of the others with it.
  private read(doc: FirestoreDocument): SpaceNoteDetail | null {
    const known = this.parsed.get(doc)
    if (known !== undefined) return known
    let note: SpaceNoteDetail | null = null
    try { note = noteFromDocument(doc, this.uid) } catch { /* Left out. */ }
    this.parsed.set(doc, note); return note
  }
  async close(): Promise<void> { this.closed = true; this.pause(); await this.pin.close() }
}
