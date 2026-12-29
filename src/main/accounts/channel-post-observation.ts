import type { PostCreationObservation, PostCreationRequest } from '../../shared/channel-post-creation'
import { documents, timestamp, type FirestoreDocument, type WireObject } from '../network/firestore-values'
import { storageBucket } from '../media/media-document'
import { channelPostPhotoPath } from '../../shared/channel-post-photo'
function listValues(field: WireObject | undefined): string[] | null {
  const values = (field?.arrayValue as { values?: { stringValue?: unknown }[] } | undefined)?.values
  return Array.isArray(values) ? values.map(value => typeof value?.stringValue === 'string' ? value.stringValue : '') : null
}
function mediaMatches(f: Record<string, WireObject>, request: PostCreationRequest): boolean {
  if (!request.photos.length) return ['mediaKeys', 'mediaTypes', 'thumbnailKeys'].every(key => f[key] === undefined)
  const keys = request.photos.map(photo => `gs://${storageBucket}/${channelPostPhotoPath(request.channelId, photo.id)}`)
  return f.thumbnailKeys === undefined && JSON.stringify(listValues(f.mediaKeys)) === JSON.stringify(keys) && JSON.stringify(listValues(f.mediaTypes)) === JSON.stringify(keys.map(() => 'image'))
}
export function observePostCreation(request: PostCreationRequest, doc: FirestoreDocument | null): PostCreationObservation {
  const observedAt = Date.now()
  if (!doc) return { outcome: 'absent', observedAt }
  const f = doc.fields
  const matching = doc.name === `${documents}/channels/${request.channelId}/posts/${request.id}` &&
    Object.entries({ id: request.id, channelId: request.channelId, text: request.text, visibility: request.visibility === 'open' ? 'public' : request.visibility, aspectRatio: '4:5' }).every(([key, value]) => f[key]?.stringValue === value) &&
    [request.authorId, request.channelId].includes(String(f.authorId?.stringValue)) && mediaMatches(f, request) // #564: or the channel itself
  let dated = false
  try { if (f.createdAt?.timestampValue && doc.updateTime) { timestamp(f.createdAt.timestampValue, ''); timestamp(doc.updateTime, ''); dated = true } } catch { /* Current malformed timestamps do not confirm the prepared post. */ }
  // Engagement and pin flags can legitimately change after posting and are not historical ACK evidence.
  return matching && dated ? { outcome: 'matching', observedAt } :
    { outcome: 'different', observedAt }
}
