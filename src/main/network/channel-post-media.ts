import type { ReadCredentials } from './firestore-rpc'
import { readGrantedStorageObject } from './granted-storage-read'
import { objectKey, sharedDownload } from '../media/shared-downloads'

// weighFirst: maxBytes is the person's automatic download limit (channel-post-pictures.ts), weighed before the bytes.
// B560: callers asking for the same object at once share one read (shared-downloads.ts).
export function downloadChannelPostMedia(auth: ReadCredentials, path: string, postId: string, signal: AbortSignal, validate: () => void, maxBytes: number, progress: (loaded: number, total: number) => void, weighFirst = false): Promise<Buffer> {
  return sharedDownload(auth, objectKey(path, postId),
    { maxBytes, over: length => length > maxBytes, error: () => new Error('Channel media response too large') },
    signal, validate, (loaded, total) => progress(loaded, total ?? 0),
    (shared, check, fan) => readChannelPostMedia(auth, path, postId, shared, check, maxBytes, (loaded, total) => fan(loaded, total), weighFirst))
}
// The read itself, unshared: download-media.ts calls it inside its own shared download.
export async function readChannelPostMedia(auth: ReadCredentials, path: string, postId: string, signal: AbortSignal, validate: () => void, maxBytes: number, progress: (loaded: number, total: number) => void, weighFirst = false): Promise<Buffer> {
  const read = await readGrantedStorageObject(auth, path, { label: 'Channel media', custom: { postId }, contentTypes: null, maxBytes, resend: false, weighFirst }, signal, validate, progress)
  return read.bytes
}
