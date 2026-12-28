import type { PendingStoryPublication, StoryPublicationObservation } from '../../shared/story-publication'
import { ownStoryFromDocument, ownStoryCollections } from '../network/own-story-document'
import { storyHiddenFrom } from '../network/story-hidden-audience'
import { documents, type FirestoreDocument } from '../network/firestore-values'
import { storyPhotoPath } from '../media/story-photo-upload-record'
import { storageBucket } from '../media/media-document'
import { tr } from '../../shared/i18n'
import { storyEnded } from '../network/story-clock'
export function observeStoryPublication(pending: PendingStoryPublication, doc: FirestoreDocument | null): StoryPublicationObservation {
  const observedAt = Date.now()
  if (!pending.time || !['submitted', 'confirmed', 'rejected'].includes(pending.state)) throw new Error(tr('현재 게시 요청 기록을 확인해 주세요.'))
  if (!doc) return { outcome: 'absent', observedAt, expiresAt: null }
  if (doc.name !== `${documents}/users/${pending.ownerId}/${ownStoryCollections[pending.privacy]}/${pending.id}`) throw new Error('Story observation path changed')
  const current = ownStoryFromDocument(doc, pending.ownerId, pending.privacy), f = doc.fields, hidden = storyHiddenFrom(doc)
  const expiresAt = current.expires.seconds * 1000 + current.expires.nanoseconds / 1000000
  const exactTime = (actual: { seconds: number; nanoseconds: number }, value: number): boolean => actual.seconds === Math.floor(value / 1000) && actual.nanoseconds === value % 1000 * 1000000
  const matching = f.ownerType?.stringValue === 'user' && f.ownerId?.stringValue === pending.ownerId && f.privacy?.stringValue === pending.privacy && f.caption?.stringValue === pending.caption && current.mediaType === 'image' && f.mediaURL?.stringValue === `gs://${storageBucket}/${storyPhotoPath(pending.ownerId, pending.id, 'full')}` && f.thumbnailURL?.stringValue === `gs://${storageBucket}/${storyPhotoPath(pending.ownerId, pending.id, 'thumbnail')}` && hidden.field === 'stored' && hidden.hiddenFrom.length === pending.hiddenFrom.length && hidden.hiddenFrom.every(uid => pending.hiddenFrom.includes(uid)) && exactTime(current.created, pending.time.createdAt) && exactTime(current.expires, pending.time.expiresAt) && (pending.audio?f.audioURL?.stringValue===`gs://${storageBucket}/${storyPhotoPath(pending.ownerId,pending.id,'audio')}`:f.audioURL===undefined) && ['durationSeconds', 'originalOwnerId', 'originalStoryId'].every(key => f[key] === undefined)
  if (storyEnded(expiresAt)) return { outcome: 'expired', observedAt, expiresAt }
  return { outcome: matching ? 'matching' : 'different', observedAt, expiresAt }
}
