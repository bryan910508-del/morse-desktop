import type { StoryHiddenChangeObservation, StoryHiddenChangeRequest } from '../../shared/story-hidden-change'
import { documents, type FirestoreDocument } from '../network/firestore-values'
import { ownStoryCollections, ownStoryFromDocument } from '../network/own-story-document'
import { storyHiddenFrom } from '../network/story-hidden-audience'
import { storyEnded } from '../network/story-clock'
export function observeStoryHiddenChange(request: StoryHiddenChangeRequest, doc: FirestoreDocument | null): StoryHiddenChangeObservation {
  let outcome: StoryHiddenChangeObservation['outcome'] = 'absent'
  if (doc) {
    if (doc.name !== `${documents}/users/${request.ownerId}/${ownStoryCollections[request.privacy]}/${request.storyId}`) throw new Error('Hidden audience story scope mismatch')
    const current = ownStoryFromDocument(doc, request.ownerId, request.privacy), hidden = JSON.stringify(storyHiddenFrom(doc).hiddenFrom)
    outcome = storyEnded(current.expires) ? 'expired' : hidden === JSON.stringify(request.desired) ? 'matching' : current.version === request.version && hidden === JSON.stringify(request.original) ? 'original' : 'different'
  }
  return { outcome, observedAt: Date.now() }
}
