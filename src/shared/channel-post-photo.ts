import { backgroundImageInfo } from './background-photo-bytes'
import { backgroundPhotoId } from './chat-background'
import { identifier, object } from './validation'
import { tr } from './i18n'

// ChannelService.createPost: up to 10 images, JPEG,
// stored as channel_posts/{channelId}/{file}.jpg with the post's upload grant.
export const maxPostPhotos = 10
// #612: 1024 px at 0.7 was drawn 1.8 times its size in the post column on a 2x screen (Telegram's photo: 1280, or 2560 in high
// quality, localimageloader.cpp:213). Written at the first of these qualities that stays under the limit.
export const maxPostPhotoEdge = 1920
export const maxPostPhotoBytes = 2 * 1024 * 1024
export const postPhotoQualities = [.85, .7, .5]
// B561: as iOS writes a post's picture (ChannelMediaPreviewGenerator.make, ChannelMediaPreview.swift:131-156 · the
// fields MorseChannelOutbox.swift:88-128): its pixel size and a 24px blurred JPEG (quality 0.5) in base64, which the
// readers draw at once and use for the place's shape (channel-post-media-document.ts:47-62).
export interface PostPhotoInfo { id: string; sha256: string; md5: string; size: number; width?: number; height?: number; blur?: string
  // #545: a video entry — its MP4 is the entry's own upload, its picture a second one.
  kind?: 'video'; duration?: number; poster?: PostVideoPoster }
export interface PostVideoPoster { id: string; sha256: string; md5: string; size: number; width: number; height: number }
export const postPhotoBlurSide = 24
const maxPostPhotoBlurChars = 4096
// #545 (iOS MorseChannelOutbox.swift:61-80 · storage.rules 280-292 isValidVideo): a post's video goes as MP4 under
// 50 MiB, a minute at most. #612: one every phone plays goes as it was picked, up to 1920 px (postVideoAsPicked); any other is
// made anew at 720p (long side ≤ 1280), as iOS's medium quality does.
export const maxPostVideoBytes = 50 * 1024 * 1024 - 1
export const maxPostVideoSeconds = 60
export const maxPostVideoEdge = 1920
export const madePostVideoEdge = 1280
const sha256Text = /^[a-f0-9]{64}$/, md5Text = /^[A-Za-z0-9+/]{22}==$/

export function postPhotoList(raw: unknown): PostPhotoInfo[] {
  // Records prepared before photos were supported have no list.
  if (raw === undefined) return []
  const fail = (): never => { throw new Error(tr('게시할 사진을 다시 선택해 주세요.')) }
  if (!Array.isArray(raw) || raw.length > maxPostPhotos) return fail()
  const hashes = (value: Record<string, unknown>, most: number): boolean => typeof value.sha256 === 'string' && sha256Text.test(value.sha256) &&
    typeof value.md5 === 'string' && md5Text.test(value.md5) && Number.isSafeInteger(value.size) && (value.size as number) >= 24 && (value.size as number) <= most
  const side = (value: unknown, most: number): boolean => Number.isSafeInteger(value) && (value as number) >= 1 && (value as number) <= most
  const photos = raw.map((item): PostPhotoInfo => {
    const value = object(item), video = value.kind === 'video'
    if (Object.keys(value).some(key => !['id', 'sha256', 'md5', 'size', 'width', 'height', 'blur', ...(video ? ['kind', 'duration', 'poster'] : [])].includes(key)) ||
      !hashes(value, video ? maxPostVideoBytes : maxPostPhotoBytes)) return fail()
    // Records prepared before B561 carry neither; a size is both sides or none. A video always carries its own.
    const edge = video ? maxPostVideoEdge : maxPostPhotoEdge
    if ((video || value.width !== undefined || value.height !== undefined) && (!side(value.width, edge) || !side(value.height, edge))) return fail()
    if (value.blur !== undefined && (typeof value.blur !== 'string' || !value.blur || value.blur.length > maxPostPhotoBlurChars || !/^[A-Za-z0-9+/]+={0,2}$/.test(value.blur))) return fail()
    const common = { id: backgroundPhotoId(value.id), sha256: value.sha256 as string, md5: value.md5 as string, size: value.size as number,
      ...(value.width !== undefined ? { width: value.width as number, height: value.height as number } : {}), ...(typeof value.blur === 'string' ? { blur: value.blur } : {}) }
    if (!video) return common
    const poster = object(value.poster ?? null)
    if (typeof value.duration !== 'number' || !Number.isFinite(value.duration) || value.duration <= 0 || value.duration > maxPostVideoSeconds + .5 ||
      Object.keys(poster).some(key => !['id', 'sha256', 'md5', 'size', 'width', 'height'].includes(key)) || !hashes(poster, maxPostPhotoBytes) ||
      !side(poster.width, maxPostPhotoEdge) || !side(poster.height, maxPostPhotoEdge)) return fail()
    return { ...common, kind: 'video', duration: value.duration, poster: { id: backgroundPhotoId(poster.id), sha256: poster.sha256 as string, md5: poster.md5 as string,
      size: poster.size as number, width: poster.width as number, height: poster.height as number } }
  })
  const ids = photos.flatMap(photo => photo.poster ? [photo.id, photo.poster.id] : [photo.id])
  if (new Set(ids).size !== ids.length) return fail()
  return photos
}
export function postPhotoBytes(raw: unknown): Uint8Array {
  if (!(raw instanceof Uint8Array) || raw.byteLength > maxPostPhotoBytes) throw new Error(tr('게시할 사진을 다시 준비해 주세요.'))
  const info = backgroundImageInfo(raw, true)
  if (info.type !== 'image/jpeg' || Math.max(info.width, info.height) > maxPostPhotoEdge) throw new Error(tr('게시할 사진을 다시 준비해 주세요.'))
  return raw
}
export function channelPostPhotoPath(channelId: string, photoId: string): string {
  return `channel_posts/${identifier(channelId)}/${backgroundPhotoId(photoId)}.jpg`
}
// #545: what this device uploads for a post, in its order — a photo; a video's MP4, then its picture.
export interface PostUpload { id: string; kind: 'image' | 'video' | 'poster'; sha256: string; md5: string; size: number; contentType: 'image/jpeg' | 'video/mp4' }
export function postUploads(photos: PostPhotoInfo[]): PostUpload[] {
  return photos.flatMap((photo): PostUpload[] => photo.kind === 'video' && photo.poster
    ? [{ id: photo.id, kind: 'video', sha256: photo.sha256, md5: photo.md5, size: photo.size, contentType: 'video/mp4' },
       { id: photo.poster.id, kind: 'poster', sha256: photo.poster.sha256, md5: photo.poster.md5, size: photo.poster.size, contentType: 'image/jpeg' }]
    : [{ id: photo.id, kind: 'image', sha256: photo.sha256, md5: photo.md5, size: photo.size, contentType: 'image/jpeg' }])
}
// Where an upload is kept (iOS MorseChannelOutbox.swift:49-80): photos in channel_posts, a video in channel_videos, its
// picture in channel_video_thumbs — each read through a read grant (storage.rules authorizedMediaRead).
export function channelPostUploadPath(channelId: string, upload: Pick<PostUpload, 'id' | 'kind'>): string {
  const channel = identifier(channelId), id = backgroundPhotoId(upload.id)
  return upload.kind === 'video' ? `channel_videos/${channel}/${id}.mp4` : upload.kind === 'poster' ? `channel_video_thumbs/${channel}/${id}.jpg` : `channel_posts/${channel}/${id}.jpg`
}
// The bytes of an upload, checked for what they must be: a prepared JPEG, or an MP4 (its first box ftyp) under 50 MiB.
export function postMediaBytes(raw: unknown, kind: PostUpload['kind']): Uint8Array {
  if (kind !== 'video') return postPhotoBytes(raw)
  if (!(raw instanceof Uint8Array) || raw.byteLength < 24 || raw.byteLength > maxPostVideoBytes ||
    raw[4] !== 0x66 || raw[5] !== 0x74 || raw[6] !== 0x79 || raw[7] !== 0x70) throw new Error(tr('게시할 영상을 다시 준비해 주세요.'))
  return raw
}

// #545: what the write line hands over for one entry — a prepared photo, or a video's MP4 and its picture.
// The window measures a video's length as it makes it; the MP4 it writes carries none of its own.
export interface OriginalPostVideo { video: Uint8Array; width: number; height: number; duration: number }
export type PostMediaInput = Uint8Array | { video: Uint8Array; poster: Uint8Array; duration: number }
export type PostMediaPart = { kind: 'image'; bytes: Uint8Array } | { kind: 'video'; bytes: Uint8Array; poster: Uint8Array; duration: number }
export function postMediaPart(raw: unknown): PostMediaPart {
  if (raw instanceof Uint8Array) return { kind: 'image', bytes: postPhotoBytes(raw) }
  const value = object(raw), duration = value.duration
  if (Object.keys(value).some(key => !['video', 'poster', 'duration'].includes(key)) || typeof duration !== 'number' || !Number.isFinite(duration) ||
    duration <= 0 || duration > maxPostVideoSeconds + .5) throw new Error(tr('게시할 영상을 다시 준비해 주세요.'))
  return { kind: 'video', bytes: postMediaBytes(value.video, 'video'), poster: postPhotoBytes(value.poster), duration: Math.round(duration * 1000) / 1000 }
}
// #545 S2: what one pick hands back, in the order picked — a photo's bytes, or a video left on disk to be played.
export type PickedPostMedia = { kind: 'image'; bytes: Uint8Array } | { kind: 'video'; id: string; name: string; size: number }
