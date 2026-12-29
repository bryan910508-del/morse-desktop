import type { ChannelCreationObservation, ChannelCreationRequest } from '../../shared/channel-creation'
import { documents, timestamp, type FirestoreDocument } from '../network/firestore-values'
import { channelDiscussionReference } from './channel-discussion-reference'
export function observeChannelCreation(request: ChannelCreationRequest, doc: FirestoreDocument | null): ChannelCreationObservation {
  const observedAt = Date.now()
  if (!doc) return { outcome: 'absent', observedAt, discussion: 'unobserved' }
  const f = doc.fields
  let dated = false
  try { if (f.createdAt?.timestampValue && doc.updateTime) { timestamp(f.createdAt.timestampValue, ''); timestamp(doc.updateTime, ''); dated = true } } catch { /* Malformed current metadata is not a creation acknowledgement. */ }
  const identity = dated && doc.name === `${documents}/channels/${request.id}` && f.id?.stringValue === request.id && f.ownerId?.stringValue === request.ownerId
  const matching = identity && Object.entries({ name: request.name, description: request.description, type: 'private', joinPolicy: request.joinPolicy ?? 'open', chatMode: 'broadcast' }).every(([key, value]) => f[key]?.stringValue === value) && f.isPublic?.booleanValue === false && f.discussionHistoryVisible?.booleanValue === true
  // Photos, tags, counters, administrators and owner caches may legitimately change after creation.
  return { outcome: matching ? 'matching' : 'different', observedAt, discussion: identity ? channelDiscussionReference(doc).status : 'unobserved' }
}
