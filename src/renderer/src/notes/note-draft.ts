import type { NoteEditDraft } from '../../../shared/space-note-edit-drafts'

export interface NoteWords { title: string; body: string }
export const sameWords = (a: NoteWords, b: NoteWords): boolean => a.title === b.title && a.body === b.body
export const editedDraft = (draft: NoteEditDraft): boolean => draft.title !== draft.baseTitle || draft.body !== draft.baseBody
// Versions are the server's save times, «seconds:nanos».
function newer(a: string, b: string): boolean {
  const [as, an] = a.split(':').map(Number) as [number, number], [bs, bn] = b.split(':').map(Number) as [number, number]
  return as !== bs ? as > bs : an > bn
}

// #743: how the note on the server stands to the draft on this device.
// 'spent': the draft says nothing the note does not: it is put away and the note is shown.
// 'draft': the draft goes on — over this version, over one the list has not brought yet, or over the note's own save, whose
//          answer has not come back (`sending`, its words).
// 'changed': the note was changed elsewhere under an edit; the person chooses.
export function meetNote(note: NoteWords & { version: string }, draft: NoteEditDraft, sending: NoteWords | null): 'spent' | 'draft' | 'changed' {
  const later = newer(note.version, draft.baseVersion)
  if (!editedDraft(draft)) return later || note.version === draft.baseVersion ? 'spent' : 'draft'
  if (!later) return 'draft'
  if (sending && sameWords(note, sending)) return 'draft'
  return sameWords(note, draft) ? 'spent' : 'changed'
}
