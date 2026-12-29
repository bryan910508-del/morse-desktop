// #399 (contracts/399-two-buckets.md): the two buckets this app reads. New pictures may be kept in Seoul one day; what is there
// already stays where it is, so an object is read from the bucket its address names, as a Telegram file carries its data centre
// (CloudDocumentMediaResource.datacenterId) — never looked for in the other one.
// - The names are written here and nowhere else: no answer, setting or message adds one. They are compared letter by letter.
// - An object travels through the app as one text, its place: the bare path for the first bucket — what every cache key, grant and
//   comparison has held until now, so nothing kept is fetched again — and gs://<bucket>/<path> for the second. A bucket can
//   not be lost on the way: code that knows only bare paths finds no folder it knows in the second form, and reads nothing.
// - This module is reached from worker threads: nothing here may need electron.
export const storageBucket = 'talky-a38c3.firebasestorage.app'
// The one in Seoul, named and made by the user (§0, 12-22): a name goes in only once it is made, for anyone could take it until then. A chat's
// and an inquiry's new files go there while seoul_media_upload is on (§6); everything else is sent to the first.
export const seoulBucket = 'morse-media-kr'
export type UploadBucket = typeof storageBucket | typeof seoulBucket
// Where an upload goes, as its record says; one that says nothing goes to the first bucket, as each did before there were two.
export function uploadBucket(written: string | undefined): UploadBucket {
  if (written === undefined || written === storageBucket) return storageBucket
  if (written === seoulBucket) return seoulBucket
  throw new Error('Unknown upload bucket')
}
const known = (bucket: string): boolean => bucket === storageBucket || bucket === seoulBucket

export interface StoragePlace { bucket: string; path: string }
export function placeOf({ bucket, path }: StoragePlace): string { return bucket === storageBucket ? path : `gs://${bucket}/${path}` }
export function splitPlace(place: string): StoragePlace {
  if (!place.startsWith('gs://')) return { bucket: storageBucket, path: place }
  const end = place.indexOf('/', 5), bucket = place.slice(5, end)
  if (end < 0 || bucket === storageBucket || !known(bucket)) throw new Error('Unknown storage place')
  return { bucket, path: place.slice(end + 1) }
}
// The folder and name inside its bucket, for the checks of scope.
export const pathIn = (place: string): string => splitPlace(place).path
// The chat whose folder an object of a message sits in, by the place or a key made from it (a frame, a slice); null for a forward's copy (chat_*/fwd_…) and
// for anything that is not a chat's.
export function roomOfPlace(place: string): string | null {
  const room = /^(?:gs:\/\/[^/]+\/)?chat_(?:media|videos|files)\/([A-Za-z0-9_-]{1,160})\//.exec(place)?.[1]
  return room && !room.startsWith('fwd_') ? room : null
}
// The address the server is asked with, and the object's own on Firebase Storage.
export function placeAddress(place: string): string { const { bucket, path } = splitPlace(place); return `gs://${bucket}/${path}` }
export function placeURL(place: string): string { const { bucket, path } = splitPlace(place); return `https://firebasestorage.googleapis.com/v0/b/${bucket}/o/${encodeURIComponent(path)}` }

// An address as a document carries it — gs:// or Firebase's https — to the bucket and path it names; null for any other bucket,
// host or form. The caller checks the path. A fragment is refused where it always was.
export function locateGs(raw: string): StoragePlace | null {
  if (!raw.startsWith('gs://')) return null
  const end = raw.indexOf('/', 5), bucket = raw.slice(5, end)
  return end > 0 && known(bucket) ? { bucket, path: raw.slice(end + 1) } : null
}
export function locate(raw: string, fragment: 'refused' | 'allowed' = 'refused'): StoragePlace | null {
  if (raw.startsWith('gs://')) return locateGs(raw)
  try {
    const url = new URL(raw)
    if (url.protocol !== 'https:' || url.hostname !== 'firebasestorage.googleapis.com' || url.port || url.username || url.password || (fragment === 'refused' && url.hash)) return null
    const match = /^\/v0\/b\/([^/]+)\/o\/(.*)$/s.exec(url.pathname)
    return match && known(match[1]!) ? { bucket: match[1]!, path: decodeURIComponent(match[2]!) } : null
  } catch { return null }
}
// An object the server shared for a chat's copies, by its address.
export function sharedObjectForm(raw: unknown, folders: readonly string[]): raw is string {
  if (typeof raw !== 'string') return false
  const place = locateGs(raw), parts = place?.path.split('/') ?? []
  return parts.length === 3 && folders.includes(parts[0]!) && /^[A-Za-z0-9_-]{1,160}$/.test(parts[1]!) && /^[^/\\\x00-\x1f\x7f]{1,300}$/.test(parts[2]!) && !parts.some(part => part === '.' || part === '..')
}
