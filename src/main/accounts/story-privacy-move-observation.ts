import type { StoryPrivacyMoveObservation, StoryPrivacyMoveRequest } from '../../shared/story-privacy-move'
import { documents, type FirestoreDocument } from '../network/firestore-values'
import { ownStoryCollections, ownStoryFromDocument } from '../network/own-story-document'
export function observeStoryPrivacyMove(request: StoryPrivacyMoveRequest, source: FirestoreDocument | null, destination: FirestoreDocument | null): StoryPrivacyMoveObservation {
  for (const [doc, privacy] of [[source, request.privacy], [destination, request.desired]] as const) {
    if (!doc) continue
    if (doc.name !== `${documents}/users/${request.ownerId}/${ownStoryCollections[privacy]}/${request.storyId}`) throw new Error('Story scope mismatch')
    ownStoryFromDocument(doc, request.ownerId, privacy)
  }
  const outcome = source ? destination ? 'both' : 'source-only' : destination ? 'destination-only' : 'neither'
  return { outcome, observedAt: Date.now() }
}
