import type { StoryCaptionSaveObservation, StoryCaptionSaveRequest } from '../../shared/story-caption-save'
import { documents, type FirestoreDocument } from '../network/firestore-values'
import { ownStoryCollections, ownStoryFromDocument } from '../network/own-story-document'
import { storyEnded } from '../network/story-clock'
export function observeStoryCaptionSave(request: StoryCaptionSaveRequest, doc: FirestoreDocument | null): StoryCaptionSaveObservation {
  const observedAt = Date.now()
  if (!doc) return { outcome: 'absent', observedAt }
  if (doc.name !== `${documents}/users/${request.ownerId}/${ownStoryCollections[request.privacy]}/${request.storyId}`) throw new Error('Current story path mismatch')
  const current = ownStoryFromDocument(doc, request.ownerId, request.privacy)
  if (storyEnded(current.expires)) return { outcome: 'expired', observedAt }
  if (current.caption === request.draft.caption) return { outcome: 'matching', observedAt }
  if (current.version === request.draft.baseVersion && current.caption === request.draft.baseCaption) return { outcome: 'original', observedAt }
  return { outcome: 'different', observedAt }
}
