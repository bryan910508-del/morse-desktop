import { withNoteChange, type NoteChange, type NotesState } from '../../shared/note-changes'
import type { NoteChangeCommand, StoredNoteChange } from '../storage/note-change-table'
import { ChangeQueue } from './change-queue'

export interface NoteChangesPort {
  store<T>(command: NoteChangeCommand): Promise<T>
  ready(): boolean
  write(change: NoteChange): Promise<void>
  changed(): void
  refused(change: NoteChange): void
}
const looks = ({ rows, folders, trash }: NotesState): string => JSON.stringify([folders, rows.map(row => [row.id, row.folderId]).sort(), trash.map(row => row.id).sort()])

// #1148: a note put into a folder, deleted or brought back, a folder made, named or deleted — also without a line (change-queue.ts).
export class NoteChanges extends ChangeQueue<NoteChange, NotesState> {
  constructor(port: NoteChangesPort, now = Date.now) {
    super({ read: () => port.store<StoredNoteChange[]>({ kind: 'note-changes-read' }), keep: change => port.store<number>({ kind: 'note-change-add', change }), over: (seq, refused) => port.store({ kind: 'note-change-over', seq, refused }),
      ready: () => port.ready(), write: change => port.write(change), changed: () => { port.changed() }, refused: change => { port.refused(change) }, apply: withNoteChange, looks }, now)
  }
  // The unsaved words a note was deleted with, while they are on their way.
  words(noteId: string): { title: string; body: string } | null {
    for (const change of this.waiting().reverse()) if (change.kind === 'trash' && !change.gone) { const draft = change.notes.find(note => note.noteId === noteId)?.draft; if (draft) return { title: draft.title, body: draft.body } }
    return null
  }
}
