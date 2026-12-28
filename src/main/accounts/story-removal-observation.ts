import type { StoryRemovalObservation, StoryRemovalRequest } from '../../shared/story-removal'
import { documents, type FirestoreDocument } from '../network/firestore-values'
import { positionMilliseconds } from '../../shared/model'
import { ownStoryCollections, ownStoryFromDocument } from '../network/own-story-document'
import { storyEnded } from '../network/story-clock'
export function observeStoryRemoval(request: StoryRemovalRequest, doc: FirestoreDocument | null): StoryRemovalObservation {
  const observedAt = Date.now()
  if (!doc) return { outcome: 'absent', observedAt }
  if (doc.name !== `${documents}/users/${request.ownerId}/${ownStoryCollections[request.privacy]}/${request.storyId}`) throw new Error('Current story path mismatch')
  const current = ownStoryFromDocument(doc, request.ownerId, request.privacy)
  if (storyEnded(current.expires)) return { outcome: 'expired', observedAt }
  if (current.version === request.version && current.caption === request.caption && current.mediaType === request.mediaType && positionMilliseconds(current.expires) === request.expiresAt) return { outcome: 'original', observedAt }
  return { outcome: 'different', observedAt }
}
