import { randomUUID } from 'node:crypto'
import { searchFold } from '../../shared/search'
import type { NotePageSearch, NotePageSearchResult } from '../../shared/space-note-search'
import type { NoteEditDraftStart, NoteEditDraft } from '../../shared/space-note-edit-drafts'
import { NotePinEditor } from './space-note-pin'
import type { NotePinRequest } from '../../shared/space-note-pin'
import { notesListPreview, type NotesListPreview, type SpaceNoteDetail, type SpaceNoteRow, type SpaceNoteSelection, type SpaceNotesSnapshot, type SpaceNotesPageRequest } from '../../shared/space-notes'
import { comparePosition, type MessagePosition } from '../../shared/model'
import { identifier } from '../../shared/validation'
import { FirestoreReader, type ReadCredentials } from '../network/firestore-rpc'
import { childId, documents, documentVersion, positionValue, timestamp, type FirestoreDocument } from '../network/firestore-values'
import { tr } from '../../shared/i18n'
// Notes format (contracts/notes-format.md §3-3): the row's line without the note's marks.
import { notePreview } from '../../shared/notes-markdown'
const empty = (): SpaceNotesSnapshot => ({ revision: null, page: { number: 1, canPrevious: false, older: null }, requestId: null, status: 'idle', message: '', limited: false, rows: [], selected: null })
export function noteFromDocument(doc: FirestoreDocument, uid: string): SpaceNoteDetail {
  const id = identifier(childId(doc.name, `${documents}/users/${uid}/spaceNotes`)), f = doc.fields
  const title = f.title?.stringValue, body = f.body?.stringValue
  if (typeof title !== 'string' || title.length > 200 || typeof body !== 'string' || body.length > 120000 || !f.updatedAt?.timestampValue) throw new Error('Unsupported note document')
  const updated = timestamp(f.updatedAt.timestampValue, id)
  let created: SpaceNoteRow['created'] = null
  try { if (f.createdAt?.timestampValue) created = timestamp(f.createdAt.timestampValue, id) } catch { /* Do not replace missing/invalid original dates with now. */ }
  const pinned = f.isPinned === undefined ? false : typeof f.isPinned.booleanValue === 'boolean' ? f.isPinned.booleanValue : null
  return { id, version: documentVersion(doc), title, body, preview: notePreview(body), created, updated, pinned }
}
export class SpaceNotesReader {
  private closed = false
  private owner: { requestId: string; abort: AbortController; reader: FirestoreReader; cursor: MessagePosition | null; history: (MessagePosition | null)[]; pageNumber: number } | null = null
  private value = empty()
  private notes = new Map<string, SpaceNoteDetail>()
  private selectedId: string | null = null
  private remoteDocs = new Map<string, FirestoreDocument>()
  readonly pin: NotePinEditor
  constructor(private readonly uid: string, private readonly auth: ReadCredentials, private readonly allowed: () => boolean, private readonly changed: () => void) { this.pin = new NotePinEditor(uid, auth, (request, exact) => this.pinSource(request, exact)) }
  get snapshot(): SpaceNotesSnapshot {
    if (this.closed || this.auth.signal.aborted || !this.allowed()) return empty()
    const copy = <T extends SpaceNoteRow>(row: T): T => ({ ...row, updated: { ...row.updated }, created: row.created ? { ...row.created } : null })
    const selected = this.value.status === 'ready' && this.selectedId ? this.notes.get(this.selectedId) : null
    return { ...this.value, page: { ...this.value.page, older: this.value.page.older ? { ...this.value.page.older } : null }, rows: this.value.rows.map(copy), selected: selected ? copy(selected) : null }
  }
  // A note of the list shown, at the version shown.
  private listed(target: NoteEditDraftStart) {
    const note = this.notes.get(target.noteId)
    if (this.closed || this.auth.signal.aborted || !this.allowed() || !this.owner || this.owner.abort.signal.aborted || this.owner.requestId !== target.requestId || this.value.status !== 'ready' || !note || !note.version || note.version !== target.version) throw new Error(tr('현재 노트 원문에서 편집을 다시 시작해 주세요.'))
    return { ...note, version: note.version }
  }
  // The words a delete keeps: of the row it was asked on, open or not.
  removalSource(target: NoteEditDraftStart): { title: string; body: string } { const note = this.listed(target); return { title: note.title, body: note.body } }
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
  pause(): void { const owner = this.owner; this.owner = null; owner?.abort.abort(); owner?.reader.close(); if (owner) this.pin.dismiss(owner.requestId); else this.pin.pause(); this.remoteDocs.clear(); this.notes.clear(); this.selectedId = null; this.value = empty(); this.publish() }
  // #479: the first page stays live when the notes tab is left (its rows and listen), as tdesktop's lists live in Data::Session
  // for the session (Dialogs::MainList, data_session.h) — only the pin editor's request and the selection go. Another page closes.
  // The lock and the account leaving the window close it (pause).
  dismiss(requestId: string): void {
    const owner = this.owner
    if (owner?.requestId !== requestId) return
    if (!this.firstPageLive(owner)) { this.pause(); return }
    this.pin.dismiss(requestId); this.selectedId = null
  }
  private firstPageLive(owner: NonNullable<SpaceNotesReader['owner']>): boolean {
    return owner.cursor === null && owner.history.length === 0 && !owner.abort.signal.aborted && (this.value.status === 'ready' || this.value.status === 'loading')
  }
  // SR14 #3: the account left the window, whose own close is refused now for an account no longer active; #479: the kept
  // first page goes too.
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
  // #479: a first page still live is taken over under the new request and shown at once — no new reader, no spinner.
  open(requestId: string): void {
    const owner = this.owner
    if (owner && owner.requestId !== requestId && this.firstPageLive(owner) && !this.closed && !this.auth.signal.aborted && this.allowed()) {
      this.pin.dismiss(owner.requestId); owner.requestId = requestId; this.pin.open(requestId); this.selectedId = null
      this.value = { ...this.value, requestId }
      this.publish(); return
    }
    this.openPage(requestId, null, [], 1)
  }
  // B503 (iOS MorseNotesListPreview.refreshFromServer): the chat list's notes row, read once when the list shows and
  // when the notes screen closes — and of the newest notes the first in the notes' own order.
  // #1149: it is the notes' first page itself, opened ahead and kept (#479), so the notes tab stands ready when it is pressed; no read of its own beside it.
  async listPreview(): Promise<NotesListPreview | null> {
    if (this.closed || this.auth.signal.aborted || !this.allowed()) throw new Error(tr('현재 계정 연결과 잠금을 확인해 주세요.'))
    if (!this.owner || (this.firstPageShown(this.owner) && !this.firstPageLive(this.owner))) this.openPage(randomUUID(), null, [], 1)
    const owner = this.owner
    if (owner && this.firstPageShown(owner)) {
      while (this.owner === owner && this.value.status === 'loading') await new Promise<void>(resolve => { this.waiting.push(resolve) })
      if (this.owner !== owner) throw new Error(tr('현재 계정 연결과 잠금을 확인해 주세요.'))
      if (this.value.status === 'ready') return notesListPreview(this.value.rows)
    }
    return this.readPreview()
  }
  private waiting: (() => void)[] = []
  private answer(): void { const waiting = this.waiting; this.waiting = []; for (const resolve of waiting) resolve() }
  private firstPageShown(owner: NonNullable<SpaceNotesReader['owner']>): boolean { return owner.cursor === null && owner.history.length === 0 }
  // The page could not be shown whole, or an older one is open: the 24 newest are read for the row alone. A note this build cannot read is left out.
  private async readPreview(): Promise<NotesListPreview | null> {
    const reader = new FirestoreReader(this.auth)
    try {
      const rows = await reader.query(`${documents}/users/${this.uid}`, { from: [{ collectionId: 'spaceNotes' }],
        orderBy: [{ field: { fieldPath: 'updatedAt' }, direction: 'DESCENDING' }], limit: { value: 24 } }, this.auth.signal)
      if (rows.length > 24) throw new Error('Note preview limit exceeded')
      return notesListPreview(rows.flatMap(doc => { try { return [noteFromDocument(doc, this.uid)] } catch { return [] } }))
    } finally { reader.close() }
  }
  page(request: SpaceNotesPageRequest): void {
    const owner = this.owner
    if (this.closed || this.auth.signal.aborted || !this.allowed() || !owner || owner.abort.signal.aborted || owner.requestId !== request.requestId || this.value.status !== 'ready') throw new Error(tr('현재 노트 페이지를 다시 불러와 주세요.'))
    if (request.direction === 'previous') {
      if (!owner.history.length) throw new Error(tr('이전 페이지 위치가 없습니다. 최근 노트부터 다시 불러와 주세요.'))
      const history = owner.history.slice(), cursor = history.pop()!
      this.openPage(request.nextRequestId, cursor, history, owner.pageNumber - 1)
      return
    }
    const older = this.value.page.older, note = older ? this.notes.get(older.noteId) : null
    if (!this.value.limited || !older || !note || !note.version || older.noteId !== request.noteId || older.version !== request.version || note.version !== request.version || !Number.isSafeInteger(owner.pageNumber + 1)) throw new Error(tr('페이지 끝의 노트가 변경되었습니다. 최신 목록에서 다시 이동해 주세요.'))
    const history = [...owner.history, owner.cursor].slice(-50)
    this.openPage(request.nextRequestId, { ...note.updated }, history, owner.pageNumber + 1)
  }
  private openPage(requestId: string, cursor: MessagePosition | null, history: (MessagePosition | null)[], pageNumber: number): void {
    if (this.closed || this.auth.signal.aborted || !this.allowed()) throw new Error(tr('현재 계정 연결과 잠금을 확인해 주세요.'))
    this.pause()
    const owner = { requestId, abort: new AbortController(), reader: new FirestoreReader(this.auth), cursor, history, pageNumber }; this.owner = owner; this.pin.open(requestId)
    const page = { number: pageNumber, canPrevious: history.length > 0, older: null }
    this.value = { ...empty(), page, requestId, status: 'loading', message: tr('본인 계정의 현재 노트 페이지를 불러오고 있습니다.') }
    const current = (): boolean => !this.closed && this.owner === owner && !owner.abort.signal.aborted && !this.auth.signal.aborted && this.allowed()
    owner.reader.watch({ query: { parent: `${documents}/users/${this.uid}`, structuredQuery: {
      from: [{ collectionId: 'spaceNotes' }], orderBy: [{ field: { fieldPath: 'updatedAt' }, direction: 'DESCENDING' }, { field: { fieldPath: '__name__' }, direction: 'DESCENDING' }], limit: { value: 51 },
      ...(cursor ? { startAt: { before: false, values: [positionValue(cursor), { referenceValue: `${documents}/users/${this.uid}/spaceNotes/${cursor.id}` }] } } : {})
    } } }, owner.abort.signal, {
      snapshot: rows => {
        if (!current()) return
        try {
          if (rows.size > 51) throw new Error('Note query limit exceeded')
          const latest = [...rows].map(([path, doc]) => { if (path !== doc.name) throw new Error('Note path mismatch'); return noteFromDocument(doc, this.uid) }).sort((a, b) => comparePosition(b.updated, a.updated))
          if (cursor && latest.some(note => comparePosition(note.updated, cursor) >= 0)) throw new Error('Note outside current page cursor')
          const boundary = latest.length > 50 ? latest[49] : null
          const visible = latest.slice(0, 50).sort((a, b) => Number(b.pinned === true) - Number(a.pinned === true) || comparePosition(b.updated, a.updated))
          this.notes = new Map(visible.map(note => [note.id, note]))
          this.remoteDocs = new Map(visible.map(note => [note.id, rows.get(`${documents}/users/${this.uid}/spaceNotes/${note.id}`)!]))
          if (this.selectedId && !this.notes.has(this.selectedId)) this.selectedId = null
          this.value = { ...this.value, revision: randomUUID(), status: 'ready', page: { ...page, older: boundary?.version ? { noteId: boundary.id, version: boundary.version } : null }, limited: latest.length > 50, message: '', rows: visible.map(({ body: _body, ...row }) => row) }
        } catch { this.remoteDocs.clear(); this.notes.clear(); this.selectedId = null; this.value = { ...empty(), page, requestId, status: 'error', message: tr('노트를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.') } }
        this.publish()
      },
      // #1149: the line gone for a moment, the list, the note open and what is being written over it stay as they are, as the chat list's do; the next
      // answer takes their place. Without this every short drop emptied the notes under a spinner.
      reconnecting: () => {},
      state: (state, error) => {
        if (!current() || state === 'ready') return
        this.remoteDocs.clear(); this.notes.clear(); this.selectedId = null
        this.value = { ...empty(), page, requestId, status: state, message: state === 'loading' ? tr('노트 연결을 확인하고 있습니다.') : error?.code === 'index' ? tr('노트를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.') : tr('노트를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.') }
        this.publish()
      }
    }, 51, 8 * 1024 * 1024, undefined, { shared: true })
    this.publish()
  }
  async close(): Promise<void> { this.closed = true; this.pause(); await this.pin.close() }
}
