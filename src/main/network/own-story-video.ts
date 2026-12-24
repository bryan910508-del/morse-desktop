import type { ReadCredentials } from './firestore-rpc'
import { readGrantedStorageObject } from './granted-storage-read'
import { pathIn } from '../media/storage-place'
import { recordStoryStep } from '../platform/story-diagnostics'
import { objectKey, sharedDownload } from '../media/shared-downloads'

// B371 2판: the key a story's video is downloaded under (B560 table) — whole or by ranges.
export const storyVideoKey = (path: string, storyId: string): string => objectKey(path, `story:${storyId}`)
export const storyVideoTypes = ['video/mp4', 'video/quicktime'] as const

// B560 · B371: a story preloaded whole and the viewer asking for the same story share the one download.
export async function downloadOwnStoryVideo(auth: ReadCredentials, path: string, storyId: string, uid: string, signal: AbortSignal, validate: () => void, maxBytes: number, progress: (loaded: number, total: number) => void): Promise<Buffer> {
  if (!pathIn(path).startsWith(`stories/user/${uid}/`)) throw new Error('Story video scope mismatch')
  return sharedDownload(auth, storyVideoKey(path, storyId), { maxBytes, over: length => length > maxBytes, error: () => new Error('Story video too large') },
    signal, validate, (loaded, total) => progress(loaded, total ?? 0), async (shared, check, fan) => {
      const read = await readGrantedStorageObject(auth, path, { label: 'Story video', custom: { storyId, ownerUid: uid }, contentTypes: storyVideoTypes, maxBytes, resend: true },
        shared, check, (loaded, total) => fan(loaded, total), marks => recordStoryStep('video-timing', marks))
      return read.bytes
    })
}
