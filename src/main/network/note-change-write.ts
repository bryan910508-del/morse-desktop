import { randomUUID } from 'node:crypto'
import { status } from '@grpc/grpc-js'
import type { NoteChange, NoteToTrash } from '../../shared/note-changes'
import { sameNoteText, type NoteText } from '../../shared/space-note-text-save'
import { DocumentWriteFailure, type FirestoreReader } from './firestore-rpc'
import { childId, documents, ReadFailure, type FirestoreDocument, type WireObject } from './firestore-values'

const failed = (error: unknown, ...codes: number[]): boolean => error instanceof DocumentWriteFailure && codes.includes(error.code)

// The server's table: these fields and no other, each of its own kind.
const kinds = { title: 'stringValue', body: 'stringValue', isPinned: 'booleanValue', folderId: 'stringValue', createdAt: 'timestampValue', updatedAt: 'timestampValue' } as const
function noteFields(doc: FirestoreDocument): Record<string, WireObject> {
  return Object.fromEntries(Object.entries(kinds).flatMap(([key, kind]) => { const value = doc.fields[key]?.[kind]; return value === undefined || value === null || (key === 'folderId' && value === '') ? [] : [[key, { [kind]: value } as WireObject]] }))
}
const words = (doc: FirestoreDocument): NoteText => ({ title: String(doc.fields.title?.stringValue ?? ''), body: String(doc.fields.body?.stringValue ?? '') })
const textFields = ({ title, body }: NoteText): Record<string, WireObject> => ({ title: { stringValue: title }, body: { stringValue: body } })
type Reader = Pick<FirestoreReader, 'commitNoteWrites' | 'getDocument' | 'query'>

// One change as the server takes it (contracts/1148-notes-like-memo.md, the server's table). Each may be sent twice: what is already so is done.
export async function writeNoteChange(from: Reader, uid: string, change: NoteChange, signal: AbortSignal): Promise<void> {
  const at = `${documents}/users/${uid}`, commit = (writes: WireObject[]): Promise<void> => from.commitNoteWrites(writes, signal)
  // Refused is refused, reading too: the change is taken back, not tried for ever.
  const read = <T>(work: Promise<T>): Promise<T> => work.catch(error => { throw error instanceof ReadFailure && error.reason === 'PERMISSION_DENIED' ? new DocumentWriteFailure(false, status.PERMISSION_DENIED) : error })
  const get = (path: string): Promise<FirestoreDocument | null> => read(from.getDocument(`${at}/${path}`, signal))
  if (change.kind === 'folder-make') {
    const { id, name, order } = change.folder
    await commit([{ update: { name: `${at}/noteFolders/${id}`, fields: { name: { stringValue: name }, order: { integerValue: String(order) } } }, currentDocument: { exists: false },
      updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }] }]).catch(error => { if (!failed(error, status.ALREADY_EXISTS, status.FAILED_PRECONDITION)) throw error })
    return
  }
  // A folder or a note deleted elsewhere meanwhile has nothing to be changed.
  const gone = (error: unknown): void => { if (!failed(error, status.NOT_FOUND, status.FAILED_PRECONDITION)) throw error }
  if (change.kind === 'folder-name') {
    await commit([{ update: { name: `${at}/noteFolders/${change.folderId}`, fields: { name: { stringValue: change.name } } }, updateMask: { fieldPaths: ['name'] }, currentDocument: { exists: true } }]).catch(gone); return
  }
  if (change.kind === 'move') {
    // Out of every folder: the field goes. `updatedAt` stays (§7-1).
    await commit([{ update: { name: `${at}/spaceNotes/${change.noteId}`, fields: change.folderId ? { folderId: { stringValue: change.folderId } } : {} }, updateMask: { fieldPaths: ['folderId'] }, currentDocument: { exists: true } }]).catch(gone); return
  }
  if (change.kind === 'purge') {
    for (let index = 0; index < change.noteIds.length; index += 250) await commit(change.noteIds.slice(index, index + 250).map(id => ({ delete: `${at}/spaceNotesTrash/${id}` })))
    return
  }
  if (change.kind === 'restore') { await restore(change.noteId, change.id); return }
  if (change.gone) { for (const note of change.notes) await erase(note); return }
  // Ten at a time, whose words fit one commit at their longest.
  for (let index = 0; index < change.notes.length; index += 10) await trash(change.notes.slice(index, index + 10))
  if (change.folderId === null) return
  // Those this device had not read, or that came into the folder since.
  for (;;) {
    const rest = await read(from.query(at, { from: [{ collectionId: 'spaceNotes' }], where: { fieldFilter: { field: { fieldPath: 'folderId' }, op: 'EQUAL', value: { stringValue: change.folderId } } }, limit: { value: 10 } }, signal))
    if (!rest.length) break
    await trash(rest.map(doc => ({ noteId: childId(doc.name, `${at}/spaceNotes`), id: randomUUID() })))
  }
  await commit([{ delete: `${at}/noteFolders/${change.folderId}` }])

  // Written among the deleted ones and taken out of the notes in one commit, as the note was when it was read: written elsewhere since, it is read again.
  async function trash(notes: NoteToTrash[]): Promise<void> {
    for (let round = 0; round < 3; round++) {
      const writes = (await Promise.all(notes.map(moved))).flat()
      if (!writes.length) return
      try { await commit(writes); return } catch (error) { if (!failed(error, status.FAILED_PRECONDITION, status.NOT_FOUND, status.ABORTED)) throw error }
    }
    throw new DocumentWriteFailure(true)
  }
  // For good, and only what the person saw or wrote: words written elsewhere since are not theirs to have said yes to (as the deletion before #1148, which went
  // by the note's version). A pin set meanwhile changes none.
  async function erase({ noteId, draft, sent, seen }: NoteToTrash): Promise<void> {
    for (let round = 0; round < 3; round++) {
      const doc = await get(`spaceNotes/${noteId}`)
      if (!doc) return
      const known = [seen, sent, ...(draft ? [draft, { title: draft.baseTitle, body: draft.baseBody }] : [])].filter(text => text !== undefined)
      if (known.length && !known.some(text => sameNoteText(words(doc), text))) throw new DocumentWriteFailure(false, status.ABORTED)
      try { await commit([{ delete: doc.name, currentDocument: { updateTime: doc.updateTime! } }]); return } catch (error) { if (!failed(error, status.FAILED_PRECONDITION, status.NOT_FOUND, status.ABORTED)) throw error }
    }
    throw new DocumentWriteFailure(true)
  }
  async function moved({ noteId, id, draft, sent }: NoteToTrash): Promise<WireObject[]> {
    const [doc, before] = await Promise.all([get(`spaceNotes/${noteId}`), get(`spaceNotesTrash/${noteId}`)])
    const put = (name: string, fields: Record<string, WireObject>): WireObject => ({ update: { name: `${at}/spaceNotesTrash/${name}`, fields }, updateTransforms: [{ fieldPath: 'deletedAt', setToServerValue: 'REQUEST_TIME' }] })
    const mine = draft && (draft.title.trim() || draft.body.trim()) ? { title: draft.title, body: draft.body } : null, same = (a: FirestoreDocument | null, text: NoteText): boolean => a !== null && sameNoteText(words(a), text)
    if (!doc) {
      // Gone already: sent before this, or deleted elsewhere — then the words of mine it never had are kept by themselves.
      if (!mine || same(before, mine) || await get(`spaceNotesTrash/${id}`)) return []
      return [put(id, textFields(mine))]
    }
    const out: WireObject = { delete: doc.name, currentDocument: { updateTime: doc.updateTime! } }, fields = noteFields(doc)
    // The server's words are ones mine were written over: mine stand for them. Written elsewhere, both are kept.
    const over = !mine || same(doc, mine) || (draft && same(doc, { title: draft.baseTitle, body: draft.baseBody })) || (sent && same(doc, sent)), text = mine && over ? mine : words(doc)
    // An older copy with other words is not covered (§7-3).
    const main = !before || same(before, text) ? noteId : mine && over ? id : `${id}-1`
    return [put(main, { ...fields, ...textFields(text) }), ...(mine && !over ? [put(id, { ...fields, ...textFields(mine) })] : []), out]
  }
  async function restore(noteId: string, id: string): Promise<void> {
    const doc = await get(`spaceNotesTrash/${noteId}`)
    if (!doc) return
    const fields: Record<string, WireObject> = { isPinned: { booleanValue: false }, ...noteFields(doc) }, folder = fields.folderId?.stringValue
    if (typeof folder === 'string' && !await get(`noteFolders/${folder}`)) delete fields.folderId
    // Its own place first; one taken meanwhile is not covered (§7-3).
    for (const name of [noteId, id]) {
      try {
        await commit([{ update: { name: `${at}/spaceNotes/${name}`, fields }, currentDocument: { exists: false }, ...(fields.updatedAt ? {} : { updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }] }) },
          { delete: doc.name, currentDocument: { exists: true } }])
        return
      } catch (error) { if (!failed(error, status.ALREADY_EXISTS, status.FAILED_PRECONDITION, status.NOT_FOUND, status.ABORTED)) throw error }
    }
    if (await get(`spaceNotesTrash/${noteId}`)) throw new DocumentWriteFailure(true)
  }
}
