import { backgroundImageInfo } from './background-photo-bytes'
import { backgroundPhotoId } from './chat-background'
import { identifier, object } from './validation'
import { tr } from './i18n'

// ChannelService.createPost: up to 10 images, longest side 1024 (resizedForChannel), JPEG,
// stored as channel_posts/{channelId}/{file}.jpg with the post's upload grant.
export const maxPostPhotos = 10
export const maxPostPhotoEdge = 1024
export const maxPostPhotoBytes = 2 * 1024 * 1024
// B561: as iOS writes a post's picture (ChannelMediaPreviewGenerator.make, ChannelMediaPreview.swift:131-156 · the
// fields MorseChannelOutbox.swift:88-128): its pixel size and a 24px blurred JPEG (quality 0.5) in base64, which the
// readers draw at once and use for the place's shape (channel-post-media-document.ts:47-62).
export interface PostPhotoInfo { id: string; sha256: string; md5: string; size: number; width?: number; height?: number; blur?: string }
export const postPhotoBlurSide = 24
const maxPostPhotoBlurChars = 4096

export function postPhotoList(raw: unknown): PostPhotoInfo[] {
  // Records prepared before photos were supported have no list.
  if (raw === undefined) return []
  const fail = (): never => { throw new Error(tr('게시할 사진을 다시 선택해 주세요.')) }
  if (!Array.isArray(raw) || raw.length > maxPostPhotos) return fail()
  const photos = raw.map(item => {
    const value = object(item)
    if (Object.keys(value).some(key => !['id', 'sha256', 'md5', 'size', 'width', 'height', 'blur'].includes(key)) || typeof value.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(value.sha256) ||
      typeof value.md5 !== 'string' || !/^[A-Za-z0-9+/]{22}==$/.test(value.md5) || !Number.isSafeInteger(value.size) || (value.size as number) < 24 || (value.size as number) > maxPostPhotoBytes) return fail()
    // Records prepared before B561 carry neither; a size is both sides or none.
    const edge = (side: unknown): boolean => Number.isSafeInteger(side) && (side as number) >= 1 && (side as number) <= maxPostPhotoEdge
    if ((value.width !== undefined || value.height !== undefined) && (!edge(value.width) || !edge(value.height))) return fail()
    if (value.blur !== undefined && (typeof value.blur !== 'string' || !value.blur || value.blur.length > maxPostPhotoBlurChars || !/^[A-Za-z0-9+/]+={0,2}$/.test(value.blur))) return fail()
    return { id: backgroundPhotoId(value.id), sha256: value.sha256, md5: value.md5, size: value.size as number,
      ...(value.width !== undefined ? { width: value.width as number, height: value.height as number } : {}), ...(typeof value.blur === 'string' ? { blur: value.blur } : {}) }
  })
  if (new Set(photos.map(photo => photo.id)).size !== photos.length) return fail()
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
