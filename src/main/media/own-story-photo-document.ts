import type { FirestoreDocument } from '../network/firestore-values'
import type { OwnStoryPhotoRequest } from '../../shared/own-story-photo'
import { locate, placeOf } from './storage-place'
export function ownStoryMediaPath(raw: unknown, uid: string): string {
  if (typeof raw !== 'string' || !raw || raw.length > 10000) throw new Error('Unsupported story media source')
  const place = locate(raw)
  if (!place) throw new Error('Unsupported story media URL')
  const path = place.path, parts = path.split('/')
  if (path.length > 1024 || parts.length !== 4 || parts[0] !== 'stories' || parts[1] !== 'user' || parts[2] !== uid || parts.some(part => !part || part === '.' || part === '..' || /[\x00-\x1f\x7f\\?#]/.test(part))) throw new Error('Story media owner path mismatch')
  return placeOf(place)
}
export function ownStoryPhotoPath(doc: FirestoreDocument, uid: string, presentation: OwnStoryPhotoRequest['presentation']): string {
  const poster = presentation === 'video-poster'
  if (doc.fields.mediaType?.stringValue !== (poster ? 'video' : 'image')) throw new Error('Story photo presentation mismatch')
  const path = ownStoryMediaPath(doc.fields[poster ? 'thumbnailURL' : 'mediaURL']?.stringValue, uid)
  if (poster && ownStoryMediaPath(doc.fields.mediaURL?.stringValue, uid) === path) throw new Error('Video and thumbnail sources must differ')
  return path
}
