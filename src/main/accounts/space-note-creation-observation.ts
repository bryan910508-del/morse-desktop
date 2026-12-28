import type { NoteCreationObservation, NoteCreationRequest } from '../../shared/space-note-creation'
import { documents, timestamp, type FirestoreDocument } from '../network/firestore-values'
export function observeNoteCreation(request: NoteCreationRequest, doc: FirestoreDocument | null): NoteCreationObservation {
  const observedAt = Date.now()
  if (!doc) return { outcome: 'absent', observedAt }
  const f = doc.fields
  let dated = false
  try {
    if (f.createdAt?.timestampValue && f.updatedAt?.timestampValue && doc.updateTime) {
      timestamp(f.createdAt.timestampValue, ''); timestamp(f.updatedAt.timestampValue, ''); timestamp(doc.updateTime, ''); dated = true
    }
  } catch { /* Current malformed timestamps are not creation acknowledgement evidence. */ }
  const matching = dated && doc.name === `${documents}/users/${request.ownerId}/spaceNotes/${request.id}` && f.title?.stringValue === request.title && f.body?.stringValue === request.body && f.isPinned?.booleanValue === request.pinned
  // Only compare current original fields. No current document can reconstruct a lost past ACK.
  return { outcome: matching ? 'matching' : 'different', observedAt }
}
