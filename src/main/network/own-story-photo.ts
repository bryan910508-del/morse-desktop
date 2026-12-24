import type { ReadCredentials } from './firestore-rpc'
import { readGrantedStorageObject } from './granted-storage-read'
import { pathIn } from '../media/storage-place'
import { recordStoryStep } from '../platform/story-diagnostics'

// weighFirst: maxBytes is the person's automatic download limit (story-preloader.ts), weighed before the bytes.
export async function downloadOwnStoryPhoto(auth: ReadCredentials, path: string, storyId: string, uid: string, signal: AbortSignal, validate: () => void, maxBytes: number, progress: (loaded: number, total: number) => void, weighFirst = false): Promise<Buffer> {
  if (!pathIn(path).startsWith(`stories/user/${uid}/`)) throw new Error('Story photo scope mismatch')
  // B416: how long each round trip of a story photo takes, for story-check.log (milliseconds, no identifiers).
  const read = await readGrantedStorageObject(auth, path, { label: 'Story photo', custom: { storyId, ownerUid: uid }, contentTypes: ['image/jpeg', 'image/png'], maxBytes, resend: true, weighFirst },
    signal, validate, progress, marks => recordStoryStep('photo-timing', marks))
  return read.bytes
}
