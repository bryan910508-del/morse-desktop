import type { ReadCredentials } from './firestore-rpc'
import { readGrantedStorageObject } from './granted-storage-read'
import { locateGs, placeOf } from '../media/storage-place'

// Files of channel stories. Reading goes through authorizeMorseMediaRead, which checks the story document
// (not expired, not hidden from this person, and the channel public or this person its owner, admin or
// subscriber) before Storage answers; writing is the channel owner's, with ownerUid and storyId metadata as
// iOS StoryService.commitUpload sets them.

export function channelStoryPath(channelId: string, storyId: string, suffix: '.jpg' | '.mp4' | '_thumb.jpg'): string {
  return `stories/channel/${channelId}/${storyId}${suffix}`
}
// The object's place from a gs:// address under the channel's story folder.
export function channelStoryObject(address: string, channelId: string): string | null {
  const place = locateGs(address)
  if (!place) return null
  const parts = place.path.split('/')
  return parts.length === 4 && parts[0] === 'stories' && parts[1] === 'channel' && parts[2] === channelId && /^[A-Za-z0-9_.-]{1,200}$/.test(parts[3]!) ? placeOf(place) : null
}

export async function downloadChannelStoryFile(auth: ReadCredentials, path: string, storyId: string, types: string[], maxBytes: number, signal: AbortSignal,
  current: () => void = () => {}, progress: () => void = () => {}): Promise<{ bytes: Buffer; contentType: string }> {
  // B416: the same read as every granted object — metadata and bytes together, kept only when size and md5 agree.
  // #561: the file's ownerUid is the person who put it up, whom the story no longer names: the channel (its folder,
  // channelStoryObject) and the story are what is checked.
  return readGrantedStorageObject(auth, path, { label: 'Channel story', custom: { storyId }, contentTypes: types, maxBytes, resend: false }, signal, current, progress)
}

export { deleteStorageObject as deleteChannelStoryFile, uploadStorageObject as uploadChannelStoryFile } from './storage-object'
